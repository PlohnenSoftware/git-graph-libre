# SPDX-License-Identifier: AGPL-3.0-or-later
# Build from the repository root:
#   docker build -f website/Dockerfile .

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS site
WORKDIR /repo
ENV ASTRO_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml package.nls.json README.md ./
COPY website/package.json website/
RUN npm install --global --no-fund --no-audit "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile --filter git-graph-libre-website
COPY website/ website/
RUN pnpm --filter git-graph-libre-website run build

FROM rust:1-alpine@sha256:8d4d01b8a90fa378730b35ca7a07c6dae02c95a3b4ca5e4905807206f26ae997 AS entry
WORKDIR /entry
COPY website/entry/ ./
RUN cargo test --release --locked && cargo build --release --locked && mkdir /empty

FROM ghcr.io/static-web-server/static-web-server:2.44.4@sha256:9816c7236b4ff2b591f0866870943efd56887803bf6fd4e7d7195790933b58d9
COPY --from=entry /entry/target/release/site-entry /site-entry
COPY --from=entry --chown=65532:65532 /empty /run/site
COPY website/sws.toml /sws.toml
COPY --from=site /repo/website/dist /public
ENV SERVER_CONFIG_FILE=/sws.toml SERVER_PORT=3000
USER 65532:65532
EXPOSE 3000
HEALTHCHECK CMD ["/site-entry", "health"]
ENTRYPOINT ["/site-entry"]
CMD []
