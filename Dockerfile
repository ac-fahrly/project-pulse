# ProjectPulse – Betrieb ohne Demodaten (11.4): ein Container für API und Oberfläche.
# Start führt zuerst die Migrationen aus (als pulse_owner), dann den Server (als pulse_app, ohne BYPASSRLS).
FROM node:22-bookworm-slim
WORKDIR /app
# pnpm über Corepack, beim Bauen geladen und für den Nutzer „node“ lesbar
ENV COREPACK_HOME=/usr/local/share/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @pulse/web build
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    API_PORT=3000 \
    WEB_DIST=/app/apps/web/dist
EXPOSE 3000
USER node
CMD ["sh", "-c", "pnpm db:migrate && pnpm start"]
