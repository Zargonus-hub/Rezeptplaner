FROM node:24-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
# Die App selbst, damit sie auch direkt über den Server läuft
COPY index.html sw.js manifest.webmanifest *.png /app/web/
COPY img /app/web/img
COPY rezepte /app/web/rezepte
RUN mkdir -p /data /backups && chown node:node /data /backups
USER node
ENV NODE_ENV=production DATA_DIR=/data BACKUP_DIR=/backups WEB_DIR=/app/web PORT=8090
EXPOSE 8090
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8090/api/health || exit 1
CMD ["node", "--max-old-space-size=96", "src/index.js"]
