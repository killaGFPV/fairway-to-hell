# Fairway to Hell: the built game, the course library and the multiplayer relay in one small Node container.
#   docker build -t fairway-to-hell .   &&   docker run -p 8080:8080 -v fth-data:/data fairway-to-hell
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV PORT=8080 DATA_DIR=/data NODE_ENV=production
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "server/server.mjs"]
