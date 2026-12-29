# The server of Pocket Kanban on a computer of your own: see docs/DOCKER.md

# The result is the same for every platform: it is made once, on the one of who builds.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run web-app && node scripts/make-container.mjs && mkdir /data

# Cloudflare's open source runtime, for the platform of the image, with the sum written in package-lock.json.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
ARG TARGETARCH
WORKDIR /runtime
COPY package.json package-lock.json ./
RUN case "$TARGETARCH" in amd64) cpu=x64 name=64 ;; arm64) cpu=arm64 name=arm64 ;; *) echo "No runtime for $TARGETARCH" >&2; exit 1 ;; esac \
  && npm ci --ignore-scripts --no-audit --no-fund --os=linux --cpu=$cpu --libc=glibc \
  && cp "node_modules/@cloudflare/workerd-linux-$name/bin/workerd" /workerd

# No shell, no package manager and no OpenSSL, which the runtime does not use; its user is not root.
FROM gcr.io/distroless/base-nossl-debian13:nonroot@sha256:a6d287ece9070d33e24682f426e24c95f3ee30ca5a5ffc0826d6be87aba0441b
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="Pocket Kanban" \
  org.opencontainers.image.description="The server for the shared boards of Pocket Kanban" \
  org.opencontainers.image.source="https://github.com/synpub/pocket-kanban" \
  org.opencontainers.image.documentation="https://github.com/synpub/pocket-kanban/blob/main/docs/DOCKER.md" \
  org.opencontainers.image.vendor="Synapsis Publishing" \
  org.opencontainers.image.licenses="AGPL-3.0-only" \
  org.opencontainers.image.version="$VERSION" \
  org.opencontainers.image.revision="$REVISION"
COPY --from=runtime --chmod=755 /workerd /usr/local/bin/workerd
COPY --from=build /build/dist/container /app
COPY --from=build --chown=nonroot:nonroot /data /data
USER nonroot
VOLUME /data
EXPOSE 8080
# Serving the web app is among what the runtime calls experimental.
ENTRYPOINT ["/usr/local/bin/workerd", "serve", "--experimental", "/app/server/wrangler.json", "--data-dir", "/data", "--socket-addr", "http=*:8080"]
