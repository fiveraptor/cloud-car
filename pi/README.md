# Pi Node (WebRTC Capture)

Dieser Teil läuft auf dem Fahrzeug (z. B. Raspberry Pi) und streamt die USB-Kamera via WebRTC über den Cloud-Server.

## Quickstart

1. System-Pakete installieren (Debian/Raspberry Pi OS):
   ```bash
   sudo apt update && sudo apt install -y python3-pip python3-dev ffmpeg libsrtp2-dev libopus-dev libvpx-dev
   ```
2. Repo auf den Pi kopieren, z. B. nach `/opt/rc-link`.
3. Python-Umgebung vorbereiten:
   ```bash
   cd /opt/rc-link/pi
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
4. Kamera testen: `python server.py` (nutzt `/dev/video0`, MJPEG, 720×480@25fps).

## Systemd-Service (optional)

Unter `systemd/` liegen Unit-Files, die als Vorlage dienen:

- `webrtc.service` – startet `server.py` beim Boot.
- `rc-tunnel.service` – hält den SSH-Reverse-Tunnel zum Cloud-Server aufrecht (`-R 8081:localhost:8080`).

Installieren:
```bash
sudo cp systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now webrtc.service rc-tunnel.service
```

Passe Benutzername, Pfade und Schlüsseldatei im Unit-File an deine Umgebung an.

## Telemetrie

Das Skript sendet CPU-, RAM- und Temperaturdaten sowie WLAN-Informationen über den DataChannel `telem`. Weitere Sensoren können im Skript ergänzt werden – die Frontend-Anzeige aktualisiert sich automatisch, wenn neue Felder unter `payload.t` auftauchen.
