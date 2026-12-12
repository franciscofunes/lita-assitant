#!/usr/bin/env bash
set -euo pipefail
# Ephemeral loopback-only fixture. No production credentials or persisted DB.
cd "$(dirname "$0")/.."
name="ltc-hydra-lab-$(openssl rand -hex 6)"
secret="$(openssl rand -hex 32)"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run -d --name "$name" \
  -p 127.0.0.1:14444:4444 -p 127.0.0.1:14445:4445 \
  -e DSN=memory -e "SECRETS_SYSTEM=$secret" \
  -e URLS_SELF_ISSUER=http://127.0.0.1:14444/ \
  -e URLS_LOGIN=http://127.0.0.1:13000/login \
  -e URLS_CONSENT=http://127.0.0.1:13000/consent \
  -e TTL_ACCESS_TOKEN=5m -e STRATEGIES_ACCESS_TOKEN=opaque \
  -e OAUTH2_PKCE_ENFORCED=true \
  oryd/hydra:v2.3.0 serve all --dev >/dev/null
ready=false
for ((i=0; i<45; i++)); do
  if curl --silent --fail --max-time 2 http://127.0.0.1:14445/health/ready >/dev/null; then ready=true; break; fi
  sleep 1
done
if [[ "$ready" != true ]]; then echo "Disposable Hydra did not become ready" >&2; exit 1; fi
node --test tests/integration/ltc-mcp-hydra.test.mjs
