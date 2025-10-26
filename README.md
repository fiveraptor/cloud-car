# RC-Link (RC Car WebRTC Stack)

Umfassende Sammlung aller Komponenten für den Low-Latency-Video- und Telemetrie-Stream deines RC-Cars. Das Repo teilt sich in zwei Hauptteile:

- `pi/` – Python-WebRTC-Gateway auf dem Fahrzeug (z. B. Raspberry Pi).
- `server/` – Öffentliche AWS-Instanz mit TURN, Nginx Reverse-Proxy und Web-Frontend.

> Hinweis: `pi/server.py` wurde unverändert übernommen (bewährte Version). Frontend und Infrastruktur wurden modernisiert und strukturiert.

## Projektstruktur

```
.
├── README.md              # dieses Dokument
├── pi/                    # Edge-Node (Raspberry Pi)
│   ├── server.py          # Video & Telemetrie WebRTC Producer
│   ├── requirements.txt   # Python-Abhängigkeiten
│   ├── README.md          # Setup-Anleitung
│   └── systemd/           # Dienstvorlagen (WebRTC + SSH-Tunnel)
└── server/                # Cloud-Node (AWS VM)
    ├── nginx/             # vHost-Konfiguration
    ├── turnserver/        # coturn-Konfiguration
    └── frontend/          # Modernes Web-UI (static files)
        └── legacy/        # gesicherte alte Oberfläche
```

## Ablauf im Betrieb

1. **Pi** startet `server.py`, liest `/dev/video0` (MJPEG, 720×480@25fps) und stellt `/offer` bereit.
2. **Reverse-Tunnel** via `ssh -R 8081:localhost:8080` verbindet Pi → AWS-Server.
3. **Nginx** empfängt `https://lc.hexcore.ch/offer` und proxyt nach `127.0.0.1:8081/offer` (durch den Tunnel).
4. **Browser-Frontend** ruft die Seite `https://lc.hexcore.ch` auf:
   - Erstellt WebRTC Offer
   - Bekommt Answer über `/offer`
   - Empfängt Video-Track + Telemetrie-DataChannel
5. **coturn** stellt ICE/TURN-Konfiguration bereit, falls direkte P2P-Verbindung nicht möglich ist.

## Deploy-Checkliste

### Raspberry Pi

- USB-Kamera an `/dev/video0` verfügbar, optional MJPEG.
- Python 3.9+, Abhängigkeiten per `pip install -r requirements.txt`.
- Optional: `systemd` Units für Autostart.
- SSH-Schlüssel für Tunnel liegt bereit.

### AWS VM

- Ubuntu/Debian mit `nginx`, `coturn`, `certbot`.
- DNS `lc.hexcore.ch` zeigt auf die VM.
- Zertifikat via `certbot` aktiv.
- `server/frontend` nach `/var/www/lc/` deployen.
- TURN-Port 3478/UDP in Security Group freigeben; HTTPS 443/TCP offen.

### Frontend-Konfiguration

Frontend funktioniert „out of the box“. Optional lassen sich Query-Parameter setzen:

- `?api=https://andere-domain` – Falls `/offer` nicht vom selben Host kommt.
- `?turn=turn.example.com&turnUser=user&turnPass=pass` – TURN-Override.

## Development / Tests

- Frontend lokal testen: `serve server/frontend` (benötigt HTTPS/Valid TURN für echtes WebRTC).
- Logs auf Pi prüfen: `journalctl -u webrtc.service -f`.
- Tunnel prüfen: `ss -tulpn | grep 8081` auf der VM.

## TODO / Ideen

- Gamepad- oder Keyboard-Steuerung integrieren und via DataChannel zum Pi schicken.
- Zusätzliche Sensoren (IMU, Akku) im Telemetriepaket ergänzen.
- Automatisierte Deploy-Skripte oder Ansible-Playbooks hinzufügen.

> Tipp: Sensible Daten (TURN-Passwort, SSH-Schlüssel) im öffentlichen Repo durch Umgebungsvariablen oder Secrets ersetzen.
