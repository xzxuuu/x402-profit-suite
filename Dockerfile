FROM node:22-bookworm-slim AS build
WORKDIR /app

# better-sqlite3 is a native Node module. Build it in a disposable stage so
# the runtime image does not need Python, make, or a C++ compiler.
RUN apt-get update \
  && apt-get install --no-install-recommends -y python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
RUN npm run build
RUN npm prune --omit=dev
# Only the validated ledger seed belongs in the image. Runtime legacy files are
# migration evidence, not a second source of operational truth.
COPY data/ledger.json ./data-seed/ledger.json

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/data-seed ./data-seed
ENV HOLDCO_DB_PATH=/app/data/holdco.sqlite
ENV PORT=8402
EXPOSE 8402
CMD ["sh", "-c", "if [ -f /app/data/holdco.sqlite ]; then :; elif [ -f /app/data/ledger.json ]; then node dist/cli-migrate.js --source /app/data --db /app/data/holdco.sqlite; else node dist/cli-migrate.js --source /app/data-seed --db /app/data/holdco.sqlite; fi && node dist/server.js"]
