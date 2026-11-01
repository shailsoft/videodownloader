FROM node:22-bookworm-slim AS client-build
WORKDIR /build/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
ENV VITE_BASE_PATH=/ VITE_API_BASE=/api VITE_USE_MOCK=false
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app/server
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5050 \
    CLIENT_DIST=/app/public \
    ONNXRUNTIME_NODE_INSTALL=skip \
    YTDLP_CHANNEL=nightly
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./
RUN npm run prepare:ytdlp && npm run prepare:animation
COPY --from=client-build /build/client/dist /app/public
USER node
EXPOSE 5050
CMD ["node", "src/server.js"]
