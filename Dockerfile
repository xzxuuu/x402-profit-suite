FROM node:22-alpine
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
ENV PORT=8402
EXPOSE 8402
CMD ["node", "dist/server.js"]
