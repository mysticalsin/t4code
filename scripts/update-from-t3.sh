#!/usr/bin/env bash
set -euo pipefail

# Conflict-Free Upstream Updater for T4 Code (Zero Data Sending Edition).
# Stages T4-owned files from their canonical paths, atomically syncs tracked files
# to the latest pingdotgg/t3code main tree (zero merge conflicts, linear fast-forward
# history for clean `git push origin main`), reapplies all 21 T4 hooks via
# apply-t4-overlay.mjs, rebuilds, and verifies tests.
#
# Usage:
#   bash scripts/update-from-t3.sh [--no-commit] [--skip-build]

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UPSTREAM_REMOTE="${T3_UPSTREAM_REMOTE:-upstream}"
UPSTREAM_URL="${T3_UPSTREAM_URL:-https://github.com/pingdotgg/t3code.git}"
NO_COMMIT=0
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --no-commit) NO_COMMIT=1 ;;
    --skip-build) SKIP_BUILD=1; NO_COMMIT=1 ;;
  esac
done

cd "$REPO_ROOT"

if ! git remote get-url "$UPSTREAM_REMOTE" >/dev/null 2>&1; then
  echo "[t4-update] Adding upstream remote '$UPSTREAM_REMOTE' -> $UPSTREAM_URL"
  git remote add "$UPSTREAM_REMOTE" "$UPSTREAM_URL"
fi

echo "[t4-update] Fetching latest upstream pingdotgg/t3code main..."
git fetch --no-tags --depth=1 "$UPSTREAM_REMOTE" main

UPSTREAM_SHA="$(git rev-parse --short "$UPSTREAM_REMOTE/main")"
UPSTREAM_FULL="$(git rev-parse "$UPSTREAM_REMOTE/main")"
UPSTREAM_MSG="$(git log -1 --pretty=%s "$UPSTREAM_REMOTE/main")"
echo "[t4-update] Latest upstream commit: ${UPSTREAM_SHA} - ${UPSTREAM_MSG}"

# Stage T4-owned files from their single canonical locations (zero duplicated overlay dirs)
STAGE_DIR="$(mktemp -d)"
cleanup() { rm -rf "$STAGE_DIR"; }
trap cleanup EXIT

T4_OWNED_FILES=(
  "DESIGN.md"
  "packages/provider-core/src/server/privacyRouterEnv.ts"
  "packages/provider-core/src/server/privacyRouterEnv.test.ts"
  "apps/server/src/privacy/PrivacyRouterHttp.ts"
  "apps/server/src/privacy/PrivacyRouterHttp.test.ts"
  "apps/web/src/components/settings/PrivacyRouterSettings.tsx"
  "apps/web/src/components/chat/PrivacyShieldPill.tsx"
  "apps/web/src/routes/_chat.settings.privacy.tsx"
  "scripts/start-t4-stack.sh"
  "scripts/apply-t4-overlay.mjs"
  "scripts/update-from-t3.sh"
  ".github/workflows/t4-privacy-ci.yml"
)

for rel in "${T4_OWNED_FILES[@]}"; do
  if [ -f "$REPO_ROOT/$rel" ]; then
    mkdir -p "$STAGE_DIR/$(dirname "$rel")"
    cp "$REPO_ROOT/$rel" "$STAGE_DIR/$rel"
  fi
done

# Atomically replace tracked files with latest upstream/main tree while preserving
# linear non-shallow main history (zero merge conflicts, fast-forward push to origin).
git read-tree -u --reset "$UPSTREAM_REMOTE/main"

# Restore T4 scripts & workflow
mkdir -p "$REPO_ROOT/scripts" "$REPO_ROOT/.github/workflows"
cp "$STAGE_DIR/scripts/apply-t4-overlay.mjs" "$REPO_ROOT/scripts/"
cp "$STAGE_DIR/scripts/update-from-t3.sh" "$REPO_ROOT/scripts/"
cp "$STAGE_DIR/scripts/start-t4-stack.sh" "$REPO_ROOT/scripts/"
if [ -f "$STAGE_DIR/.github/workflows/t4-privacy-ci.yml" ]; then
  cp "$STAGE_DIR/.github/workflows/t4-privacy-ci.yml" "$REPO_ROOT/.github/workflows/"
fi
chmod +x "$REPO_ROOT/scripts/apply-t4-overlay.mjs" "$REPO_ROOT/scripts/update-from-t3.sh" "$REPO_ROOT/scripts/start-t4-stack.sh"

echo "[t4-update] Reapplying T4 Zero Data Sending overlay..."
node "$REPO_ROOT/scripts/apply-t4-overlay.mjs" "$REPO_ROOT" --source "$STAGE_DIR"
node "$REPO_ROOT/scripts/apply-t4-overlay.mjs" "$REPO_ROOT" --check

if [ "$SKIP_BUILD" -eq 0 ]; then
  echo "[t4-update] Syncing dependencies and rebuilding T4 Code..."
  vp i
  vp run --filter @t3tools/web build
  vp run --filter t3 build:bundle

  echo "[t4-update] Running T4 Privacy verification tests..."
  vp test run \
    packages/provider-core/src/server/privacyRouterEnv.test.ts \
    packages/provider-core/src/server/instanceEnvironment.test.ts \
    apps/server/src/privacy/PrivacyRouterHttp.test.ts
fi

if [ "$NO_COMMIT" -eq 0 ]; then
  git add -A
  if git diff --cached --quiet; then
    echo "[t4-update] Already up to date with pingdotgg/t3code@${UPSTREAM_FULL} (no changes to commit)."
  else
    git commit -m "feat(t4): Zero Data Sending Privacy Pre-Router overlay on upstream t3code@${UPSTREAM_SHA}"
    echo "[t4-update] Committed clean T4 Code on top of pingdotgg/t3code@${UPSTREAM_FULL}"
  fi
else
  echo "[t4-update] Applied on top of pingdotgg/t3code@${UPSTREAM_FULL} (--no-commit)"
fi
