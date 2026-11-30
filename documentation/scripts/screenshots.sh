#!/usr/bin/env bash
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
web="$root/web"
img="$root/documentation/static/img"
playwright_version=${PLAYWRIGHT_VERSION:-1.65.1}
port=4173
url="http://localhost:$port/demo/"
work=$(mktemp -d)

pnpm --dir "$web" install --frozen-lockfile
pnpm --dir "$web" build:demo
npm install --silent --no-save --prefix "$work" "playwright@$playwright_version"
"$work/node_modules/.bin/playwright" install chromium

if curl -s -o /dev/null "http://localhost:$port/"; then
	echo "Port $port is in use. Stop the server on it and run again." >&2
	exit 1
fi
(cd "$web" && exec node_modules/.bin/vite preview --mode demo --port "$port" --strictPort >/dev/null) &
server=$!
trap 'kill "$server"; rm -rf "$work"' EXIT
curl -sf --retry 30 --retry-connrefused --retry-delay 1 -o /dev/null "$url"

NODE_PATH="$work/node_modules" node "$root/documentation/scripts/screenshots.cjs" "$url" "$work/poster.png" "$img/qui-hero.png"

cwebp -quiet -q 85 -resize 1400 840 "$work/poster.png" -o "$img/qui-hero.webp"
