# Stage 1: build the React UI
# Built on the runner's own platform; only the runtime stage is per-architecture.
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS web
WORKDIR /app/web
COPY bin/deploy/pnpm/package.json bin/deploy/pnpm/package-lock.json /opt/pnpm/
RUN npm ci --prefix /opt/pnpm --ignore-scripts --no-audit --no-fund
ENV PATH=/opt/pnpm/node_modules/.bin:$PATH
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY web .
# vite.config.ts reads the release version from the root package.json
COPY package.json /app/package.json
RUN pnpm build

# Production dependencies are pure JavaScript: the terminal UI's, the backend's HTTP server (Hono) and the review agent (Pi).
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS terminal-deps
WORKDIR /app
COPY bin/deploy/pnpm/package.json bin/deploy/pnpm/package-lock.json /opt/pnpm/
RUN npm ci --prefix /opt/pnpm --ignore-scripts --no-audit --no-fund
ENV PATH=/opt/pnpm/node_modules/.bin:$PATH
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

# Runtime = node + python3 + venv + gh + pocketbase in one image
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ARG PB_VERSION=0.40.4
ARG GH_VERSION=2.92.0
ARG TARGETARCH=amd64

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    libgomp1 \
    libvulkan1 \
    procps \
    git \
    ca-certificates \
    curl \
    unzip \
 && curl -fsSL "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip" -o /tmp/pb.zip \
 && unzip -o /tmp/pb.zip pocketbase -d /usr/local/bin && rm /tmp/pb.zip \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${TARGETARCH}.tar.gz" \
    | tar -xz -C /usr/local/bin --strip-components=2 "gh_${GH_VERSION}_linux_${TARGETARCH}/bin/gh" \
 && apt-get clean && rm -rf /var/lib/apt/lists/*

# Client only, for sandbox runs on a daemon the operator connects (bin/deploy/sandbox.yml). Nothing uses it by default.
COPY --from=docker:29.10.2-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 /usr/local/bin/docker /usr/local/bin/docker

WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY core ./core
COPY tui ./tui
COPY --from=terminal-deps /app/node_modules ./node_modules
RUN chmod +x /app/tui/codeotter.ts /app/bin/start.sh \
 && ln -s /app/tui/codeotter.ts /usr/local/bin/codeotter
COPY --from=web /app/web/dist ./web/dist
# start.sh hands pb_data to this user and drops root before PocketBase and the server start.
RUN groupadd --system --gid 10001 codeotter \
 && useradd --system --uid 10001 --gid codeotter --create-home --home-dir /home/codeotter --shell /usr/sbin/nologin codeotter \
 && mkdir -p /app/pb_data && chown codeotter:codeotter /app/pb_data \
 && command -v setpriv >/dev/null

ENV PB_URL=http://127.0.0.1:8090 PORT=4747 PR_SCORER_DATA=/app/pb_data/local S1_DEVICE=cpu PR_SCORER_PYTHON=python3 CODEOTTER_CONTAINER=1
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -sf http://127.0.0.1:4747/healthz >/dev/null || exit 1
VOLUME ["/app/pb_data"]
CMD ["sh", "/app/bin/start.sh"]
