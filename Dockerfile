FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js usuarios.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public
ENV NODE_ENV=production PORT=3100 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3100/health || exit 1
CMD ["node", "server.js"]
