# Build stage
FROM node:24.15-alpine AS frontend-builder

# Install git for cloning
RUN apk add --no-cache git

# Update and enable Corepack
RUN npm install -g corepack@latest && \
    corepack enable

WORKDIR /app/web

COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY web ./
COPY internal/themes/testdata/outside_files.json /app/internal/themes/testdata/
COPY internal/api/handlers/testdata/preview_actions.json /app/internal/api/handlers/testdata/
RUN pnpm run build

# Go build stage
# Use BUILDPLATFORM to build on native architecture (fast)
FROM --platform=$BUILDPLATFORM golang:1.27-alpine3.23 AS go-builder

# Install build dependencies
RUN apk add --no-cache git

# Cross-compilation arguments from Docker BuildKit
ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT

WORKDIR /app

# Copy go mod files
COPY go.mod go.sum ./
RUN go mod download

# Copy source code
COPY . .
COPY --from=frontend-builder /app/web/dist ./web/dist

# Build arguments
ARG VERSION=dev
ARG GIT_COMMIT=""
ARG BUILD_DATE=""

# Set cross-compilation environment variables
ENV GOOS=${TARGETOS} \
    GOARCH=${TARGETARCH}

# Handle ARM variants
RUN case "${TARGETARCH}" in \
      "arm") \
        case "${TARGETVARIANT}" in \
          "v6") export GOARM=6 ;; \
          "v7") export GOARM=7 ;; \
        esac \
      ;; \
    esac

# Build the application
RUN CGO_ENABLED=0 go build \
    -ldflags "-s -w -X github.com/autobrr/qui/internal/buildinfo.Version=${VERSION} -X github.com/autobrr/qui/internal/buildinfo.Commit=${GIT_COMMIT} -X github.com/autobrr/qui/internal/buildinfo.Date=${BUILD_DATE}" \
    -o qui ./cmd/qui

# Final stage
FROM alpine:3.23

LABEL org.opencontainers.image.source="https://github.com/autobrr/qui"

# Set environment variables for config paths
ENV HOME="/config" \
    XDG_CONFIG_HOME="/config" \
    XDG_DATA_HOME="/config"

# Install only what the binary and supported container workflows need at runtime.
# The Go binary is statically linked (CGO_ENABLED=0) so no libc/openssl needed.
# curl and bash stay for the External Programs feature and existing container workflows.
# ca-certificates: TLS connections to qBittorrent, trackers, update checks
# tzdata: timezone display in logs and UI
# su-exec: privilege drop in the entrypoint when PUID/PGID are set
RUN apk --no-cache add ca-certificates curl tzdata bash su-exec

WORKDIR /config

# Declare volume for persistent data
VOLUME /config

# Copy binary and entrypoint
COPY --from=go-builder /app/qui /usr/local/bin/
COPY distrib/docker/entrypoint.sh /entrypoint.sh

# Verify Compose user mode still works when shared PUID/PGID variables are present.
RUN PUID=99 PGID=100 su-exec 99:100 /entrypoint.sh --version

EXPOSE 7476

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:7476/health || \
        wget --no-verbose --tries=1 --spider 'http://[::1]:7476/health' || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["serve"]
