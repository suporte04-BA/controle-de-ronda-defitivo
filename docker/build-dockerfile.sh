#!/usr/bin/env bash
# Gera docker/Dockerfile autocontido: build de produção + projeto compactado em base64.
# Uso: ./build-dockerfile.sh   (na pasta docker/ ou na raiz)
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
cd "$ROOT"

echo "== 1/3 build de produção =="
if [ ! -d node_modules ]; then
  npm ci
fi
if [ ! -d server/node_modules ]; then
  npm ci --prefix server
fi
npx vite build

echo "== 2/3 empacotando o projeto =="
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -czf "$TMP/project.tar.gz" \
  --exclude='./node_modules' \
  --exclude='./.git' \
  --exclude='./.env' \
  --exclude='./.dev.vars' \
  --exclude='./.wrangler' \
  --exclude='./docker/Dockerfile' \
  --exclude='./dist/server/.vite' \
  -C "$ROOT" .
base64 -w 0 "$TMP/project.tar.gz" > "$TMP/project.b64"
cp "$TMP/project.b64" /tmp/opencode/live/debug-project.b64
SRC_SIZE="$(du -h "$TMP/project.tar.gz" | cut -f1)"

echo "== 3/3 gerando docker/Dockerfile (arquivo: $SRC_SIZE compactado) =="
{
  cat <<'HEADER'
# =============================================================================
# Controle de Ronda - BA Elétrica - Dockerfile AUTOCONTIDO (gerado).
# Todo o projeto (código + build de produção) está compactado em base64 abaixo.
# Para usar em outro servidor basta este arquivo:
#   docker build -t controle-ronda .
#   docker run -d -p 2768:2768 --env-file .env controle-ronda
# Nao edite manualmente: regenere com docker/build-dockerfile.sh
# =============================================================================
FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=2768 \
    HOST=0.0.0.0

# Projeto completo (código-fonte + dist de produção), compactado em base64.
# Dividido em blocos para funcionar tambem no builder classico do Docker.
HEADER
  # 60 KB por bloco: limite do builder classico e 65535 caracteres por instrucao.
  # Cada bloco e um ARQUIVO separado (cNNNN) para nao sofrer copy-up do overlayfs:
  # anexar ao mesmo arquivo faria cada camada guardar uma copia completa (O(n^2)).
  { fold -w 60000 "$TMP/project.b64"; echo; } > "$TMP/chunks.txt"
  mapfile -t CHUNKS < "$TMP/chunks.txt"
  TOTAL="${#CHUNKS[@]}"
  # 1 bloco por RUN: instrucoes muito longas estouram o builder classico.
  GRUPO=1
  i=0
  while [ "$i" -lt "$TOTAL" ]; do
    cmd=""
    j="$i"
    while [ "$j" -lt "$((i + GRUPO))" ] && [ "$j" -lt "$TOTAL" ]; do
      frag="$(printf "printf '%%s' '%s' > /tmp/c%04d" "${CHUNKS[$j]}" "$j")"
      if [ -n "$cmd" ]; then
        cmd="$cmd && \\"$'\n'"  $frag"
      else
        cmd="$frag"
      fi
      j=$((j + 1))
    done
    printf 'RUN %s\n' "$cmd"
    i=$((i + GRUPO))
  done
  cat <<'FOOTER'

RUN cat /tmp/c* | base64 -d | tar -xz -C /app \
  && rm -f /tmp/c* \
  && test -f /app/dist/server/index.js \
  && test -f /app/server/server.mjs

EXPOSE 2768

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/" >/dev/null || exit 1

CMD ["node", "server/server.mjs"]
FOOTER
} > "$DIR/Dockerfile"

echo "OK: $DIR/Dockerfile ($(du -h "$DIR/Dockerfile" | cut -f1))"
