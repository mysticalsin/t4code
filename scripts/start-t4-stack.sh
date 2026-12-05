#!/usr/bin/env bash
set -euo pipefail

# Launches T4 Code (Zero Data Sending Edition of T3 Code):
#   1. Rust GLiNER ONNX Privacy Pre-Router + Universal Any-LLM API + Native MCP Server (port 8899)
#   2. T4 Code Server + Production Web UI with auto-routed coding agent privacy (port 3773)
#
# Uses isolated ~/.t4 state directory so ~/.t3/userdata is NEVER modified.

ALLM_DIR="${ALLM_DIR:-$HOME/dev/anything-llm-privacy-router}"
T4_DIR="${T4_DIR:-$HOME/dev/t4code}"
T4_HOME="${T4CODE_HOME:-$HOME/.t4}"
RUST_BIN="${RUST_BIN:-$ALLM_DIR/bin/privacy-router}"
MODEL_DIR="${CLOAK_MODEL_DIR:-$ALLM_DIR/models/gliner/gliner-pii-fp16}"
VAULT_PATH="${PRIVACY_CLOAK_VAULT_PATH:-$T4_HOME/privacy-vault.enc}"
VAULT_KEY_FILE="${PRIVACY_CLOAK_MASTER_KEY_FILE:-$T4_HOME/privacy-vault.enc.key}"
PORT_SIDECAR="${CLOAK_PORT:-8899}"
PORT_T4="${T4_PORT:-3773}"

export NO_PROXY="${NO_PROXY:+${NO_PROXY},}127.0.0.1,localhost,::1"
export no_proxy="$NO_PROXY"

mkdir -p "$T4_HOME"

if [ ! -x "$RUST_BIN" ]; then
  echo "[t4] Building Rust privacy-router binary..."
  mkdir -p "$(dirname "$RUST_BIN")"
  CARGO_TARGET_DIR=/tmp/privacy-router-rust-target cargo build --offline --release --features onnx-gliner \
    --bin privacy-router --manifest-path "$ALLM_DIR/services/cloak-detector/Cargo.toml"
  cp /tmp/privacy-router-rust-target/release/privacy-router "$RUST_BIN"
  chmod +x "$RUST_BIN"
fi

if [ ! -f "$T4_DIR/apps/server/dist/bin.mjs" ] || [ ! -d "$T4_DIR/apps/web/dist" ]; then
  echo "[t4] Building T4 Code web and server bundles..."
  (cd "$T4_DIR" && vp run --filter @t3tools/web build && vp run --filter t3 build:bundle)
fi

cleanup() {
  echo ""
  echo "[t4] Stopping T4 Code and Rust Privacy Pre-Router..."
  [ -n "${PID_T4:-}" ] && kill "$PID_T4" 2>/dev/null || true
  [ -n "${PID_RUST:-}" ] && kill "$PID_RUST" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "[t4] Starting Rust GLiNER Privacy Pre-Router on 127.0.0.1:${PORT_SIDECAR}..."
CLOAK_LISTEN_ADDR="127.0.0.1:${PORT_SIDECAR}" \
CLOAK_MODEL_DIR="$MODEL_DIR" \
CLOAK_ONNX_THREADS="${CLOAK_ONNX_THREADS:-4}" \
PRIVACY_CLOAK_CLOAK_LOCAL_PROVIDERS="${PRIVACY_CLOAK_CLOAK_LOCAL_PROVIDERS:-true}" \
PRIVACY_CLOAK_VAULT_PATH="$VAULT_PATH" \
PRIVACY_CLOAK_MASTER_KEY_FILE="$VAULT_KEY_FILE" \
"$RUST_BIN" &
PID_RUST=$!

RUST_OK=0
for _ in $(seq 1 60); do
  if /usr/bin/curl --noproxy '*' -fsS "http://127.0.0.1:${PORT_SIDECAR}/health" >/dev/null 2>&1; then
    RUST_OK=1
    break
  fi
  sleep 0.5
done
if [ "$RUST_OK" -ne 1 ]; then
  echo "[t4] ERROR: Rust Privacy Pre-Router failed to become healthy on port ${PORT_SIDECAR}" >&2
  exit 1
fi

echo "[t4] Starting T4 Code Server on http://127.0.0.1:${PORT_T4} (isolated state: ${T4_HOME})..."
(
  cd "$T4_DIR"
  T4_PRIVACY_CLOAK_ENABLED=true \
  T4_PRIVACY_INTERCEPT_AGENTS=true \
  T4_PRIVACY_ROUTER_URL="http://127.0.0.1:${PORT_SIDECAR}" \
  PRIVACY_CLOAK_ENABLED=true \
  PRIVACY_CLOAK_SIDECAR_URL="http://127.0.0.1:${PORT_SIDECAR}" \
  PRIVACY_CLOAK_BIN_PATH="$RUST_BIN" \
  CLOAK_MODEL_DIR="$MODEL_DIR" \
  PRIVACY_CLOAK_VAULT_PATH="$VAULT_PATH" \
  node apps/server/dist/bin.mjs \
    --host 127.0.0.1 \
    --port "$PORT_T4" \
    --base-dir "$T4_HOME" \
    --no-browser
) &
PID_T4=$!

T4_OK=0
for _ in $(seq 1 40); do
  if /usr/bin/curl --noproxy '*' -fsS "http://127.0.0.1:${PORT_T4}/api/privacy-router/status" >/dev/null 2>&1; then
    T4_OK=1
    break
  fi
  sleep 0.5
done
if [ "$T4_OK" -ne 1 ]; then
  echo "[t4] ERROR: T4 Code server failed to become healthy on port ${PORT_T4}" >&2
  exit 1
fi

echo ""
echo "[t4] T4 CODE ZERO DATA SENDING STACK HEALTHY:"
echo "[t4]   T4 Code UI            : http://127.0.0.1:${PORT_T4}"
echo "[t4]   T4 Privacy Settings   : http://127.0.0.1:${PORT_T4}/settings/privacy"
echo "[t4]   Rust Privacy Router   : http://127.0.0.1:${PORT_SIDECAR}"
echo "[t4]   MCP Streamable HTTP   : http://127.0.0.1:${PORT_SIDECAR}/mcp"
echo "[t4]   MCP Stdio Command     : $RUST_BIN --mcp-stdio"
echo "[t4]   Isolated State Dir    : ${T4_HOME}"
echo ""
wait "$PID_T4"
