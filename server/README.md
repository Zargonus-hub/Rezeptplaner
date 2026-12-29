# Rezeptplaner-Server (Entwurf)

Konten, Haushalte und automatischer Abgleich für den Rezeptplaner. Ein Node-Prozess mit einer SQLite-Datei, einzige Abhängigkeit ist `ws`.

| Datei | Aufgabe |
| --- | --- |
| `src/app.js` | Schnittstelle, Haushalte, Abgleich, Live-Kanal, Auslieferung der App |
| `src/db.js` | Datenbank-Schema |
| `src/auth.js` | Passwörter, Schlüssel, Codes, Bremse gegen Durchprobieren |
| `src/backup.js`, `src/restore.js` | Tägliche Sicherung (14 Tage) und Wiederherstellung |
| `../tools/sync-client.js` | Gegenstück in der App |

## Ausprobieren am Laptop

Braucht Node 22.13 oder neuer.

```sh
cd server
npm ci
WEB_DIR=.. npm start
```

Im Log steht ein Link mit `#setup=…`, damit legst du das Admin-Konto an. Für ein zweites „Gerät“ ein privates Browserfenster nehmen. Über die IP im Heimnetz (`http://192.168.…`) geht der Abgleich nicht, der Browser verlangt dafür HTTPS oder `localhost`.

## Auf dem Server mit Docker

```sh
cp .env.example .env    # PUBLIC_URL eintragen
docker compose up -d --build
docker compose logs     # Link zum Admin-Konto
```

Auf TrueNAS als App über „Install via YAML“, mit eigenen Pfaden:

```yaml
include:
  - path: /mnt/POOL/rezeptplaner/app/server/docker-compose.yml
    env_file: /mnt/POOL/rezeptplaner/app/server/.env
```

### Apache davor

`a2enmod proxy proxy_http proxy_wstunnel headers ssl rewrite`, dann im vHost der Adresse (Port 443):

```apache
ProxyPreserveHost On
ProxyRequests Off
ProxyTimeout 3600
RewriteEngine On
RewriteCond %{HTTP:Upgrade} =websocket [NC]
RewriteRule ^/(.*)$ ws://SERVER-IP:8090/$1 [P,L]
ProxyPass        / http://SERVER-IP:8090/
ProxyPassReverse / http://SERVER-IP:8090/
```

## Sicherung zurückspielen

```sh
docker compose stop
docker compose run --rm rezeptplaner node src/restore.js /backups/rezeptplaner-JJJJ-MM-TT.db
docker compose up -d
```

Der bisherige Stand bleibt als Datei liegen. Danach gleichen alle Geräte einmal vollständig ab.

## Tests

`npm test`

## App bauen

`node tools/build_app.mjs <Quellstand.html> index.html` setzt `tools/sync-client.js` ein und übersetzt für ältere Safari-Versionen.
