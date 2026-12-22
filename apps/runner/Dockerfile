# Personal Runner image (amd64 and arm64, e.g. a home server or Raspberry Pi 5).
# Build from the repo root:
#   docker buildx build --platform linux/amd64,linux/arm64 -f apps/runner/Dockerfile -t pet-runner .
# Run (state, including the private key, lives in the volume):
#   docker run --rm -it -v pet-runner:/state -e PET_RUNNER_MODEL=llama3.2 \
#     -e PET_RUNNER_BASE_URL=http://host.docker.internal:11434/v1 pet-runner pair --server https://… --code …
# The bundle is plain JavaScript, so it is built once on the build machine's own
# platform; running Node under QEMU emulation for arm64 crashed now and then
# (illegal instruction during pnpm install).
FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @pet-agent/runner... \
 && pnpm --filter @pet-agent/runner build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PET_RUNNER_STATE_DIR=/state
COPY --from=build /repo/apps/runner/dist/pet-runner.js ./pet-runner.js
RUN mkdir -p /state && chown node:node /state
VOLUME /state
USER node
ENTRYPOINT ["node", "pet-runner.js"]
CMD ["run"]
