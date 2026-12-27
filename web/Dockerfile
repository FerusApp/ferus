# Build from the root of the repository:  docker build -f web/Dockerfile --build-arg ENGINE=http://engine:8921 .
FROM node:24-bookworm-slim AS build
WORKDIR /app
# Where the pages send /api, /v1 and /box. It is written into the build.
ARG ENGINE
# Where they send /updates.
ARG UPDATES
ARG NOINDEX
ENV ENGINE=$ENGINE UPDATES=$UPDATES NOINDEX=$NOINDEX NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp/package.json packages/mcp/
COPY packages/chatbox/package.json packages/chatbox/
COPY engine/package.json engine/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund --workspace=ferus-web --workspace=ferus-sdk --workspace=ferus-mcp --workspace=ferus-chatbox --include-workspace-root
COPY packages ./packages
COPY web ./web
COPY straight-test ./straight-test
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3400
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/web ./web
COPY --from=build /app/straight-test ./straight-test
USER node
WORKDIR /app/web
EXPOSE 3400
CMD ["sh", "-c", "exec node ../node_modules/next/dist/bin/next start -p $PORT"]
