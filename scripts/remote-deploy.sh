#!/usr/bin/env bash
set -euo pipefail

# Executed on cPanel server via SSH
BUNDLE_PATH="${1:?Usage: remote-deploy.sh <bundle.tar.gz> <app_root>}"
APP_ROOT="${2:?Missing app_root}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Extracting bundle to $TMP_DIR..."
tar -xzf "$BUNDLE_PATH" -C "$TMP_DIR"

mkdir -p "$APP_ROOT"

echo "Deploying to $APP_ROOT (preserving private/config.php and private/data/)..."
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude='private/config.php' --exclude='private/data/' --exclude='public/.well-known/' "$TMP_DIR/" "$APP_ROOT/"
else
  rm -rf "$APP_ROOT/public/assets" "$APP_ROOT/public/api"
  cp -a "$TMP_DIR/." "$APP_ROOT/"
fi

echo "Running database migrations..."
php "$APP_ROOT/private/migrate.php"

echo "Deployment complete!"
