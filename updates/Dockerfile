# Build from the root of the repository:  docker build -f updates/Dockerfile .
FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8930 DATA_DIR=/data
WORKDIR /app
COPY updates ./updates
COPY web/public/token.html ./web/public/token.html
EXPOSE 8930
CMD ["node", "updates/server.ts"]
