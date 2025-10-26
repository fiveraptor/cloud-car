#!/usr/bin/env python3
import asyncio, json, psutil, time, subprocess
from aiohttp import web
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.contrib.media import MediaPlayer, MediaRelay
from aiortc.rtcconfiguration import RTCConfiguration, RTCIceServer

# === ICE: STUN + dein TURN (UDP) ===
ICE = RTCConfiguration(iceServers=[
    RTCIceServer(urls=["stun:stun.l.google.com:19302"]),
    RTCIceServer(
        urls=[
            "turn:lc.hexcore.ch:3478?transport=udp",
            "turn:lc.hexcore.ch:3478?transport=tcp",
        ],
        username="lc",
        credential="JorisBieg230505*",
    ),
])

# === USB-Kamera-Parameter ===
# Aktuelle USB-Cam liefert YUYV 4:2:2, max. stabil 640x480 @ 30fps.
WIDTH, HEIGHT, FPS = 640, 480, 30  # bei Bedarf anpassen


_relay = MediaRelay()
_camera_player = None
_camera_lock = None
_active_peers = set()


def _get_camera_lock():
    global _camera_lock
    if _camera_lock is None:
        _camera_lock = asyncio.Lock()
    return _camera_lock


async def _acquire_track():
    """Gibt eine weiterleitbare Video-Track-Instanz zurück und startet die Kamera bei Bedarf."""
    global _camera_player, _relay
    lock = _get_camera_lock()
    async with lock:
        if _camera_player is None:
            _camera_player = h264_player()
        # Relay erzeugt für jeden Zuschauer eine eigene Track-Instanz.
        track = _relay.subscribe(_camera_player.video)
    return track


async def _register_peer(pc):
    lock = _get_camera_lock()
    async with lock:
        _active_peers.add(pc)


async def _release_peer(pc):
    global _camera_player, _relay
    lock = _get_camera_lock()
    async with lock:
        _active_peers.discard(pc)
        if not _active_peers and _camera_player:
            try:
                await _camera_player.stop()
            except Exception:
                pass
            _camera_player = None
            _relay = MediaRelay()


def h264_player():
    # USB-Kamera DIREKT per v4l2 einlesen (keine extra Skripte).
    # Tipp: Falls deine Cam MJPEG kann, ent-kommentiere "input_format": "mjpeg" (spart CPU).
    return MediaPlayer(
        "/dev/video0",
        format="v4l2",
        options={
            "video_size": f"{WIDTH}x{HEIGHT}",
            "framerate": str(FPS),
            # Standard (YUYV 4:2:2); bei MJPEG-fähigen Cams kannst du "mjpeg" setzen.
            "input_format": "yuyv422",
        },
    )

def wifi_stats():
    """WLAN-Signal (dBm) + Bitraten via `iw`. Fallback auf /proc/net/wireless."""
    try:
        out = subprocess.check_output(["iw", "dev"], text=True, timeout=1.0)
        iface = None
        for line in out.splitlines():
            line = line.strip()
            if line.startswith("Interface"):
                cand = line.split()[1]
                if cand.startswith(("wl", "wlan")):
                    iface = cand
                    break
        if not iface:
            raise RuntimeError("no wlan iface")

        out = subprocess.check_output(["iw", "dev", iface, "link"], text=True, timeout=1.0)
        sig_dbm = None; tx_mbps = None; rx_mbps = None; ssid = None
        for line in out.splitlines():
            s = line.strip()
            if s.startswith("SSID:"):
                ssid = s.split("SSID:",1)[1].strip()
            elif s.startswith("signal:"):
                # "signal: -48 dBm"
                try: sig_dbm = float(s.split()[1])
                except: pass
            elif s.startswith("tx bitrate:"):
                # "tx bitrate: 72.2 MBit/s"
                try: tx_mbps = float(s.split()[2])
                except: pass
            elif s.startswith("rx bitrate:"):
                try: rx_mbps = float(s.split()[2])
                except: pass
        return {"wifi_dbm": sig_dbm, "wifi_tx": tx_mbps, "wifi_rx": rx_mbps, "wifi_iface": iface, "wifi_ssid": ssid}
    except Exception:
        # Fallback: /proc/net/wireless -> Linkqualität ~0..70
        try:
            with open("/proc/net/wireless") as f:
                lines = f.read().strip().splitlines()
            if len(lines) >= 3:
                parts = lines[2].split()
                link = float(parts[2].rstrip('.'))
                qual = round(link / 70.0 * 100.0, 1)
                return {"wifi_quality": qual}
        except Exception:
            pass
        return {}

def sys_stats():
    temps = psutil.sensors_temperatures()
    cpu_temp = None
    for _, arr in temps.items():
        if arr and hasattr(arr[0], "current"):
            cpu_temp = arr[0].current
            break
    mem = psutil.virtual_memory()
    return {
        "cpu": psutil.cpu_percent(interval=None),
        "ram": mem.percent,
        "cpu_temp": cpu_temp,
        "uptime": int(time.time() - psutil.boot_time()),
    }

async def telemetry_task(dc):
    prev = None
    while True:
        s = sys_stats()
        s.update(wifi_stats())

        def changed(k, thr):
            a = s.get(k); b = None if not prev else prev.get(k)
            if a is None or b is None: return True
            try: return abs(a - b) >= thr
            except TypeError: return a != b

        send = (
            prev is None
            or changed("cpu", 5) or changed("ram", 5) or changed("cpu_temp", 2)
            or changed("wifi_dbm", 2) or changed("wifi_quality", 5)
            or changed("wifi_tx", 5) or changed("wifi_rx", 5)
        )

        if send:
            payload = {"t": s, "ts": int(time.time() * 1000)}  # Telemetrie + Timestamp (ms)
            try:
                dc.send(json.dumps(payload))
            except Exception:
                break
            prev = s

        await asyncio.sleep(1.0)  # 1 Hz

async def offer(request):
    # CORS/Preflight
    if request.method == "OPTIONS":
        return web.Response(headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
        })

    params = await request.json()
    pc = RTCPeerConnection(configuration=ICE)

    cleanup_started = False

    async def cleanup(delay=0):
        nonlocal cleanup_started
        if cleanup_started:
            return
        cleanup_started = True
        if delay:
            await asyncio.sleep(delay)
        await _release_peer(pc)
        try:
            await pc.close()
        except Exception:
            pass

    try:
        track = await _acquire_track()
        if not track:
            raise web.HTTPInternalServerError(text="Keine Videoquelle verfügbar")
        pc.addTrack(track)
        await _register_peer(pc)
    except Exception:
        await cleanup()
        raise

    @pc.on("datachannel")
    def on_dc(dc):
        if dc.label == "telem":
            # Ping-Echo (RTT): 9 Bytes => 0xF0 + u64 ms
            @dc.on("message")
            def _on_msg(msg):
                if isinstance(msg, (bytes, bytearray)) and len(msg) >= 9 and msg[0] == 0xF0:
                    dc.send(msg)  # echo zurück für RTT im Client
            asyncio.create_task(telemetry_task(dc))

    @pc.on("connectionstatechange")
    def _on_conn_state():
        state = pc.connectionState
        if state in ("failed", "closed"):
            asyncio.create_task(cleanup())
        elif state == "disconnected":
            asyncio.create_task(cleanup(delay=2))

    @pc.on("iceconnectionstatechange")
    def _on_ice_state():
        state = pc.iceConnectionState
        if state in ("failed", "closed"):
            asyncio.create_task(cleanup())

    try:
        await pc.setRemoteDescription(RTCSessionDescription(params["sdp"], params["type"]))
        answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)

        return web.json_response(
            {"sdp": pc.localDescription.sdp, "type": pc.localDescription.type},
            headers={"Access-Control-Allow-Origin":"*"}
        )
    except Exception:
        await cleanup()
        raise

app = web.Application()
app.router.add_post("/offer", offer)
app.router.add_route("OPTIONS", "/offer", offer)

if __name__ == "__main__":
    web.run_app(app, port=8080)
