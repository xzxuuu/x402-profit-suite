FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
RUN npm run build
RUN npm prune --omit=dev
COPY data ./data-seed
ENV HOLDCO_DB_PATH=/app/data/holdco.sqlite
ENV PORT=8402
EXPOSE 8402
CMD ["sh", "-c", "if [ -f /app/data/ledger.json ]; then node dist/cli-migrate.js --source /app/data --db /app/data/holdco.sqlite; else node dist/cli-migrate.js --source /app/data-seed --db /app/data/holdco.sqlite; fi && node dist/server.js"]
