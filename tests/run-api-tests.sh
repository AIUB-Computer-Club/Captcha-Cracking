#!/usr/bin/env bash
set -euo pipefail

export DB_HOST="${DB_HOST:-127.0.0.1}"
export DB_PORT="${DB_PORT:-3306}"
export DB_NAME="${DB_NAME:-captcha_cracking_test}"
export DB_USER="${DB_USER:-root}"
export DB_PASSWORD="${DB_PASSWORD:-root}"

echo "Running migrations on $DB_NAME..."
php backend/private/migrate.php

echo "Seeding test admin..."
php backend/private/create-admin.php admin admin12345 Administrator

echo "Generating fixture photo pack..."
export CAPTCHA_PHOTO_DIR="${CAPTCHA_PHOTO_DIR:-/tmp/ccp-photo-pack}"
php tests/fixtures/make-photo-pack.php "$CAPTCHA_PHOTO_DIR"

echo "Starting PHP built-in server on 127.0.0.1:8000..."
php -S 127.0.0.1:8000 -t backend/api >/tmp/php-test-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8000/health.php >/dev/null 2>&1; then
    break
  fi
  sleep 0.3
done

echo "Running API end-to-end tests..."
API_BASE="http://127.0.0.1:8000" node --test tests/api.test.mjs
