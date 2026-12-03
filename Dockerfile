FROM node:26-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/pnpm/pnpm:12.26.0 /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done
ENV pnpm_config_store_dir=/pnpm-store \
  CHECKPOINT_DISABLE=1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --frozen-lockfile --prod --ignore-scripts && pnpm rebuild

FROM base AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm install --frozen-lockfile --ignore-scripts
COPY prisma.config.ts ./
COPY prisma prisma
COPY src src
RUN pnpm build && pnpm exec prisma generate

FROM base AS runtime
COPY --from=prod-deps /app/node_modules node_modules
COPY prisma.config.ts ./
COPY prisma prisma
COPY scripts scripts
COPY src src
COPY --from=build /app/src/generated src/generated
COPY --from=build /app/src/admin/public/admin.css src/admin/public/
# node_modules is fixed at build time; pnpm's pre-run install check, or fetching packageManager's
# pnpm, would need the network and a writable home
ENV NODE_ENV=production \
  HUEXOLOTL_HOST=0.0.0.0 \
  OCFL_ROOT=/ocfl \
  pnpm_config_verify_deps_before_run=false \
  pnpm_config_manage_package_manager_versions=false
EXPOSE 8080
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.HUEXOLOTL_PORT || 8080}/api/capabilities`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/index.ts"]
