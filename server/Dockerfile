FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5050 ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN npm run prepare:ytdlp && npm run prepare:animation
USER node
EXPOSE 5050
CMD ["node", "src/server.js"]
