const params = new URLSearchParams(window.location.search);

function normaliseBase(urlLike) {
  try {
    const url = new URL(urlLike, window.location.href);
    return url.origin;
  } catch (err) {
    return `${window.location.protocol}//${window.location.host}`;
  }
}

const defaultApi = params.get("api") ? normaliseBase(params.get("api")) : `${window.location.protocol}//${window.location.host}`;
const turnHost = params.get("turn") || window.location.hostname;
const turnUser = params.get("turnUser") || "lc";
const turnPass = params.get("turnPass") || "JorisBieg230505*";

const config = {
  apiBase: defaultApi,
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    {
      urls: [
        `turn:${turnHost}:3478?transport=udp`,
        `turn:${turnHost}:3478?transport=tcp`,
      ],
      username: turnUser,
      credential: turnPass,
    },
  ],
};

const dom = {
  status: document.querySelector("[data-conn-status]"),
  statusText: document.querySelector("[data-conn-status-text]"),
  retryBtn: document.querySelector("[data-action=\"retry\"]"),
  video: document.querySelector("[data-video]"),
  videoOverlay: document.querySelector("[data-video-overlay]") ?? document.body,
  videoStatus: document.querySelector("[data-video-status]") ?? document.body,
  videoMeta: document.querySelector("[data-video-meta]") ?? document.body,
};

const fieldRefs = new Map();
document.querySelectorAll("[data-field]").forEach((el) => {
  fieldRefs.set(el.dataset.field, el);
});

function setField(name, value) {
  const target = fieldRefs.get(name);
  if (target) {
    target.textContent = value ?? "-";
  }
}

function setStatus(state, text) {
  if (dom.status) {
    dom.status.dataset.state = state;
  }
  if (dom.statusText) {
    dom.statusText.textContent = text;
  }
}

function setVideoStatus(text) {
  if (dom.videoStatus) {
    dom.videoStatus.textContent = text;
  }
}

function setVideoMeta(text) {
  if (dom.videoMeta) {
    dom.videoMeta.textContent = text ?? "";
    dom.videoMeta.style.display = text ? "inline-flex" : "none";
  }
}

function formatPercent(v) {
  if (typeof v !== "number" || Number.isNaN(v)) return "-";
  return `${Math.round(v)} %`;
}

function formatTemp(v) {
  if (typeof v !== "number" || Number.isNaN(v)) return "-";
  return `${Math.round(v)} °C`;
}

function formatDuration(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "-";
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatDbm(value) {
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  return `${value.toFixed(0)} dBm`;
}

function formatBitrate(bps) {
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps <= 0) return "-";
  const units = ["bps", "Kbps", "Mbps", "Gbps"];
  let idx = 0;
  let val = bps;
  while (val >= 1000 && idx < units.length - 1) {
    val /= 1000;
    idx += 1;
  }
  const digits = idx === 0 ? 0 : val < 10 ? 1 : 0;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

function formatLoss(lossFraction) {
  if (typeof lossFraction !== "number" || !Number.isFinite(lossFraction)) return "-";
  return `${(lossFraction * 100).toFixed(2)} %`;
}

function formatAge(timestampMs) {
  if (!timestampMs) return "-";
  const diff = Date.now() - timestampMs;
  if (diff < 0) return "0.0 s";
  return `${(diff / 1000).toFixed(1)} s`;
}

let pc;
let dc;
let pingInterval;
let statsInterval;
let ageInterval;
let reconnectTimer;
let reconnectAttempts = 0;
let lastTelemetryTs;
let sessionCounter = 0;
const statsHistory = {
  inbound: null,
};

setField("api-target", config.apiBase);
setField("turn", `${turnUser}@${turnHost}:3478/udp`);

function cleanupConnection() {
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }
  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
  if (ageInterval) {
    clearInterval(ageInterval);
    ageInterval = null;
  }
  if (dc) {
    try {
      dc.close();
    } catch (err) {
      console.debug("dc close", err);
    }
    dc = null;
  }
  if (pc) {
    try {
      pc.close();
    } catch (err) {
      console.debug("pc close", err);
    }
    pc = null;
  }
}

function scheduleReconnect(reason) {
  if (reconnectTimer) return;
  cleanupConnection();
  reconnectAttempts = Math.min(reconnectAttempts + 1, 6);
  const delay = Math.min(15000, 2000 * reconnectAttempts);
  setStatus("disconnected", reason || `Neuversuch in ${(delay / 1000).toFixed(0)}s`);
  setField("network-state", reason || "Reconnecting");
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    startSession();
  }, delay);
}

function updateTelemetry(payload) {
  if (!payload || typeof payload !== "object") return;
  const t = payload.t || {};
  lastTelemetryTs = payload.ts || Date.now();

  setField("cpu", t.cpu != null ? formatPercent(t.cpu) : "-" );
  setField("ram", t.ram != null ? formatPercent(t.ram) : "-" );
  setField("cpu-temp", t.cpu_temp != null ? formatTemp(t.cpu_temp) : "-" );
  setField("uptime", t.uptime != null ? formatDuration(t.uptime) : "-" );

  const signal = formatDbm(t.wifi_dbm);
  const signalParts = [];
  if (signal) signalParts.push(signal);
  if (typeof t.wifi_quality === "number") signalParts.push(`${t.wifi_quality.toFixed(0)} %`);
  setField("wifi-signal", signalParts.length ? signalParts.join(" · ") : "-");

  const rateParts = [];
  if (typeof t.wifi_tx === "number") rateParts.push(`TX ${t.wifi_tx.toFixed(1)} Mbit/s`);
  if (typeof t.wifi_rx === "number") rateParts.push(`RX ${t.wifi_rx.toFixed(1)} Mbit/s`);
  setField("wifi-rate", rateParts.length ? rateParts.join("\n") : "-");

  setField("telem-age", formatAge(lastTelemetryTs));

  if (!ageInterval) {
    ageInterval = window.setInterval(() => {
      if (!lastTelemetryTs) {
        setField("telem-age", "-");
        return;
      }
      setField("telem-age", formatAge(lastTelemetryTs));
    }, 1000);
  }
}

function handleBinaryMessage(buffer) {
  if (!buffer || buffer.byteLength < 9) return;
  const view = new DataView(buffer);
  if (view.getUint8(0) !== 0xf0) return;
  const sent = Number(view.getBigUint64(1, false));
  const rtt = Math.max(0, performance.now() - sent);
  setField("dc-rtt", `${Math.round(rtt)} ms`);
}

async function pollStatsLoop() {
  if (statsInterval) {
    clearInterval(statsInterval);
  }

  statsInterval = window.setInterval(async () => {
    if (!pc) return;
    try {
      const stats = await pc.getStats();
      let candidatePair;
      let inbound;
      let track;
      stats.forEach((report) => {
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) {
          candidatePair = report;
        }
        if (report.type === "inbound-rtp" && report.kind === "video") {
          inbound = report;
        }
        if (report.type === "track" && report.kind === "video") {
          track = report;
        }
      });

      if (candidatePair && typeof candidatePair.currentRoundTripTime === "number") {
        setField("ice-rtt", `${Math.round(candidatePair.currentRoundTripTime * 1000)} ms`);
      }

      if (inbound) {
        if (typeof inbound.jitterBufferDelay === "number" && typeof inbound.jitterBufferEmittedCount === "number" && inbound.jitterBufferEmittedCount > 0) {
          const delayMs = Math.max(0, Math.round((inbound.jitterBufferDelay * 1000) / inbound.jitterBufferEmittedCount));
          setField("video-delay", `${delayMs} ms`);
        }
        if (statsHistory.inbound && inbound.timestamp > statsHistory.inbound.timestamp) {
          const bytesDelta = inbound.bytesReceived - statsHistory.inbound.bytes;
          const timeDelta = (inbound.timestamp - statsHistory.inbound.timestamp) / 1000;
          if (timeDelta > 0) {
            const bitrateBps = (bytesDelta * 8) / timeDelta;
            setField("bitrate", formatBitrate(bitrateBps));
          }
          const lostDelta = inbound.packetsLost - statsHistory.inbound.packetsLost;
          const receivedDelta = inbound.packetsReceived - statsHistory.inbound.packetsReceived;
          const total = receivedDelta + Math.max(0, lostDelta);
          if (total > 0) {
            setField("loss", formatLoss(Math.max(0, lostDelta) / total));
          }
        }
        statsHistory.inbound = {
          bytes: inbound.bytesReceived,
          packetsLost: inbound.packetsLost,
          packetsReceived: inbound.packetsReceived,
          timestamp: inbound.timestamp,
        };
        if (typeof inbound.framesPerSecond === "number") {
          setField("fps", `${inbound.framesPerSecond.toFixed(1)} fps`);
        }
      }

      if (track) {
        if (track.frameWidth && track.frameHeight) {
          setField("resolution", `${track.frameWidth}×${track.frameHeight}`);
          setVideoMeta(`${track.frameWidth}×${track.frameHeight}`);
        }
        if (typeof track.framesPerSecond === "number") {
          setField("fps", `${track.framesPerSecond.toFixed(1)} fps`);
        }
      }
    } catch (err) {
      console.debug("stats error", err);
    }
  }, 1000);
}

async function startSession(manual = false) {
  if (manual) {
    reconnectAttempts = 0;
  }
  cleanupConnection();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  sessionCounter += 1;
  setField("session", `#${sessionCounter} · ${new Date().toLocaleTimeString()}`);
  setStatus("connecting", "Verbinde…");
  setVideoStatus("Warte auf Stream…");
  setVideoMeta("");
  setField("network-state", "Initialisiere");
  setField("ice-rtt", "-");
  setField("dc-rtt", "-");
  setField("bitrate", "-");
  setField("loss", "-");
  setField("video-delay", "-");
  setField("wifi-signal", "-");
  setField("wifi-rate", "-");

  try {
    pc = new RTCPeerConnection({ iceServers: config.iceServers });
    pc.addTransceiver("video", { direction: "recvonly" });

    pc.addEventListener("connectionstatechange", () => {
      setField("network-state", pc.connectionState);
      if (pc.connectionState === "connected") {
        reconnectAttempts = 0;
        setStatus("connected", "Verbunden");
        setField("video-state", "Aktiv");
      } else if (pc.connectionState === "failed") {
        scheduleReconnect("ICE fehlgeschlagen");
      } else if (pc.connectionState === "disconnected") {
        scheduleReconnect("Verbindung verloren");
      } else if (pc.connectionState === "connecting") {
        setStatus("connecting", "ICE-Handschlag…");
      }
    });

    pc.addEventListener("iceconnectionstatechange", () => {
      setField("network-state", pc.iceConnectionState);
    });

    dom.video.addEventListener("playing", () => {
      setVideoStatus("Live");
      setField("video-state", "Läuft");
    });
    dom.video.addEventListener("waiting", () => setVideoStatus("Buffering…"));
    dom.video.addEventListener("emptied", () => setVideoStatus("Stream gestoppt"));

    pc.addEventListener("track", (event) => {
      if (event.streams && event.streams[0]) {
        dom.video.srcObject = event.streams[0];
      }
    });

    dc = pc.createDataChannel("telem", { ordered: true });
    dc.binaryType = "arraybuffer";

    dc.addEventListener("open", () => {
      setField("network-state", "DataChannel offen");
      setStatus("connected", "DataChannel aktiv");
      if (pingInterval) window.clearInterval(pingInterval);
      pingInterval = window.setInterval(() => {
        if (!dc || dc.readyState !== "open") return;
        const buf = new ArrayBuffer(9);
        const view = new DataView(buf);
        view.setUint8(0, 0xf0);
        view.setBigUint64(1, BigInt(Math.floor(performance.now())), false);
        dc.send(buf);
      }, 1000);
      if (!statsInterval) {
        pollStatsLoop();
      }
    });

    dc.addEventListener("close", () => {
      setField("network-state", "DataChannel geschlossen");
      setField("dc-rtt", "-");
    });

    dc.addEventListener("message", async (event) => {
      if (event.data instanceof ArrayBuffer) {
        handleBinaryMessage(event.data);
        return;
      }
      if (event.data instanceof Blob) {
        handleBinaryMessage(await event.data.arrayBuffer());
        return;
      }
      try {
        const parsed = JSON.parse(event.data);
        updateTelemetry(parsed);
      } catch (err) {
        console.debug("telemetry parse", err);
      }
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    setField("network-state", "Sende Offer");
    const response = await fetch(`${config.apiBase}/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sdp: offer.sdp, type: offer.type }),
    });

    if (!response.ok) {
      throw new Error(`API Fehler ${response.status}`);
    }

    const answer = await response.json();
    await pc.setRemoteDescription(answer);
    setField("network-state", "Warte auf ICE");
    setStatus("connecting", "Warte auf ICE");
    pollStatsLoop();
  } catch (err) {
    console.error("startSession", err);
    setStatus("error", "Verbindungsfehler");
    scheduleReconnect("Fehler – neuer Versuch");
  }
}

if (dom.retryBtn) {
  dom.retryBtn.addEventListener("click", () => {
    reconnectAttempts = 0;
    startSession(true);
  });
}

startSession();
