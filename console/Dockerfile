# The local Cerberus console app as a container image (ADR 0038, step 21.10b): recorded data only,
# no live mode, no boto3. Local only, owner on one machine. Not production, no authentication.
# Publish to 127.0.0.1 only: `make app-docker`. The build context is the repo root; the allowlist
# is console/Dockerfile.dockerignore (the root .dockerignore belongs to orchestration/runner).
#
# Base images are pinned by digest (multi-platform index digest); the tag is in the comment.
# Dependabot (/console, docker) proposes new digests.

# Stage 1: build the web app (console/web, ADR 0040) with Bun. Nothing from this stage but dist/
# reaches the final image.
# oven/bun:1.5.0-slim
FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS build
WORKDIR /src/console
# A frozen install needs the root, every workspace member (client-core, tui, web) and the lockfile.
COPY console/package.json console/bun.lock console/bunfig.toml console/tsconfig.base.json ./
COPY console/client-core/package.json client-core/package.json
COPY console/client-core/tsconfig.json client-core/tsconfig.json
COPY console/client-core/src/ client-core/src/
COPY console/tui/package.json tui/package.json
COPY console/web/package.json web/package.json
RUN bun install --frozen-lockfile --ignore-scripts
COPY console/web/ web/
WORKDIR /src/console/web
RUN bun run build && bun run check-bundle

# Stage 2: the runtime. No ARG here, no ENV that holds a secret, no VOLUME.
# python:3.12-slim-bookworm
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
ENV PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY console/requirements-app.txt console/requirements-app.txt
# Hash-pinned, no dependency resolution. The live requirements (boto3) are never installed.
RUN pip install --no-cache-dir --require-hashes --no-deps -r console/requirements-app.txt

# The layout of the repository, because the code finds its data and dist/ by relative path.
# Files stay owned by root; uid 10001 can read and cannot write them.
COPY console/cerberus_app/ console/cerberus_app/
COPY console/cerberus_console/ console/cerberus_console/
COPY console/cerberus_landing/ console/cerberus_landing/
COPY observability/showcase/explorer.json observability/showcase/security.json observability/showcase/
COPY --from=build /src/console/web/dist/ console/web/dist/
# Read for everyone, write for nobody but root, whatever the umask of the build host was.
RUN chmod -R u=rwX,go=rX /app

WORKDIR /app/console
USER 10001:10001
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen(u.Request('http://127.0.0.1:8765/api/health', headers={'Host': '127.0.0.1:8765'}), timeout=4)"]
ENTRYPOINT ["python", "-m", "cerberus_app", "--container"]
