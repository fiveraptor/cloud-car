# Cloud Server (AWS VM)

Dieser Teil läuft auf der öffentlichen Instanz (z. B. AWS EC2) und stellt HTTPS, TURN und das Web-Frontend bereit.

## Komponenten

- `nginx/lc.conf` – vHost-Konfiguration inklusive HTTPS-Redirect und Reverse-Proxy nach `127.0.0.1:8081/offer`.
- `turnserver/turnserver.conf` – Minimal-Setup für `coturn` (UDP 3478, Relay-Ports 49152-65535).
- `frontend/` – Moderne Weboberfläche (`index.html`, `styles.css`, `app.js`).

## Setup-Schritte

1. Benötigte Pakete:
   ```bash
   sudo apt update
   sudo apt install nginx coturn certbot python3-certbot-nginx
   ```
2. TURN-Konfiguration nach `/etc/turnserver.conf` kopieren und Dienst aktivieren:
   ```bash
   sudo cp turnserver/turnserver.conf /etc/turnserver.conf
   sudo systemctl enable --now coturn
   ```
3. Nginx-VHost bereitstellen:
   ```bash
   sudo cp nginx/lc.conf /etc/nginx/sites-available/lc.conf
   sudo ln -sf /etc/nginx/sites-available/lc.conf /etc/nginx/sites-enabled/lc.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. Zertifikate via Let's Encrypt:
   ```bash
   sudo certbot --nginx -d lc.hexcore.ch
   ```
5. Frontend-Dateien nach `/var/www/lc/` kopieren:
   ```bash
   sudo mkdir -p /var/www/lc
   sudo rsync -av server/frontend/ /var/www/lc/
   ```

## Reverse Tunnel

Die Pi-Seite muss einen Reverse-Tunnel herstellen (`ssh -R 8081:localhost:8080 ubuntu@<vm>`). Nginx leitet `/offer` dann automatisch an diesen lokalen Port weiter.

## Service-Überwachung

- `systemctl status nginx`
- `systemctl status coturn`
- Zertifikate: `sudo systemctl list-timers | grep certbot`

Weitere Anleitungen zur Fehlersuche findest du im Haupt-README.
