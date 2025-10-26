# Frontend (AWS VM)

Moderne Single-Page-Oberfläche für den Video- und Telemetrie-Stream. Die Dateien können direkt als statische Seite (z. B. via Nginx) ausgeliefert werden.

## Aufbau

- `index.html` – Einstiegspunkt, bindet Styles und das ES-Module `app.js`.
- `styles.css` – Responsives Dark-Theme mit Fokus auf Telemetrie.
- `app.js` – Verbindet sich per WebRTC mit der Pi-Instanz, verwaltet Telemetrie und Statusanzeigen.
- `legacy/index.html` – gesicherte Altversion der vorherigen Oberfläche.

## Konfiguration

Standardmäßig nutzt das Skript denselben Host wie der Browser-Aufruf. Es lassen sich Parameter per Query-String setzen:

- `?api=https://example.com` – überschreibt das Ziel für den `/offer`-Endpoint.
- `?turn=turn.example.com` – TURN-Host anpassen.
- `?turnUser=user&turnPass=secret` – TURN-Zugangsdaten überschreiben.

## Telemetrie & Metriken

- **System** zeigt CPU/RAM, Temperatur, Uptime.
- **Netzwerk** trennt Wi-Fi-Signal (`dBm`, Qualität) und Datenraten, ICE-RTT sowie RTT über den Telemetrie-DataChannel.
- **Video** bietet Auflösung, FPS, Bitrate, Paketverluste und die geschätzte **Video-Latenz** (mittlere Playout-Verzögerung des Browser-Puffers, berechnet aus WebRTC `jitterBufferDelay`).

## Deployment

1. Dateien nach `/var/www/lc/` (oder gewünschtes Webroot) kopieren.
2. Nginx-Konfiguration (`../nginx/lc.conf`) zeigt bereits auf diesen Pfad.
3. Optional: Mit einem Build-Tool (z. B. rsync) synchronisieren oder via CI/CD ausliefern.

## Lokaler Test

Ohne HTTPS blockieren viele Browser WebRTC. Für Tests kann `npm install -g serve` genutzt werden und anschließend:

```bash
serve server/frontend
```

Der TURN-Server muss erreichbar sein; ansonsten im Browser `chrome://webrtc-internals` zur Fehlersuche nutzen.
