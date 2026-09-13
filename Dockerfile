FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=optional
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
RUN npm run build
RUN npm prune --omit=dev --omit=optional
COPY data ./data-seed
ENV PORT=8402
EXPOSE 8402
CMD ["node", "dist/server.js"]
