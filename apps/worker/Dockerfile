# Agent worker image (Railway or any container host). Build from the repo root:
#   docker build -f apps/worker/Dockerfile -t pet-agent-worker .
FROM node:26-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @pet-agent/worker... \
 && pnpm --filter @pet-agent/worker build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/apps/worker/dist/main.js ./main.js
USER node
CMD ["node", "main.js"]
