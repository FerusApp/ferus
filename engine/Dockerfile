# Build from the root of the repository:  docker build -f engine/Dockerfile .
FROM node:24-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/sdk/package.json packages/sdk/
COPY engine/package.json engine/
RUN npm ci --omit=dev --workspace=ferus-engine --workspace=ferus-sdk --include-workspace-root=false

FROM node:24-bookworm-slim
ENV NODE_ENV=production DATA_DIR=/data PORT=8921
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/sdk ./packages/sdk
COPY engine/package.json engine/tsconfig.json ./engine/
COPY engine/src ./engine/src
# The database lives on a volume at /data. A volume that belongs to root needs RAILWAY_RUN_UID=0 on Railway.
WORKDIR /app/engine
EXPOSE 8921
CMD ["node", "--conditions=source", "src/main.ts"]
