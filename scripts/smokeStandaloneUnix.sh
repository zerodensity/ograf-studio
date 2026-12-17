#!/usr/bin/env sh
# Run from the repository root on a native Linux or macOS runner with Node.js 22.
set -eu
export LC_ALL=C

binary=${1:-./release/OGrafStudioServer-linux-x64}
port=${2:-4398}
skill=${3:-./skills/ograf-authoring/ograf-authoring.zip}
target=${4:-}
fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) host=linux-x64 ;;
  Linux-aarch64) host=linux-arm64 ;;
  Darwin-x86_64)
    [ "$(sysctl -in sysctl.proc_translated)" != 1 ] || fail 'Run the Intel check on native Intel hardware.'
    host=macos-x64 ;;
  Darwin-arm64) host=macos-arm64 ;;
  *) fail 'Expected a native x64 or arm64 Linux or macOS runner.' ;;
esac
if [ -z "$target" ]; then
  case "${binary##*/}" in
    OGrafStudioServer-*) target=${binary##*OGrafStudioServer-} ;;
    *) target=$host ;; # Allow a renamed executable for local checks.
  esac
fi
[ "$target" = "$host" ] || fail "Expected $target, found $host."
[ -x "$binary" ] || fail "Missing executable or execute permission: $binary"

case "$host" in
  linux-*)
    case "$host:$(file -b "$binary")" in
      linux-x64:ELF\ 64-bit\ LSB*x86-64*|linux-arm64:ELF\ 64-bit\ LSB*aarch64*) ;;
      *) fail "Unexpected binary format for $host: $binary" ;;
    esac ;;
  macos-*)
    [ "$(lipo -archs "$binary")" = "$(uname -m)" ] || fail "Unexpected Mach-O architecture: $binary"
    signature=$(codesign --display --verbose=4 "$binary" 2>&1) || fail "$signature"
    printf '%s\n' "$signature" | grep -Fxq 'Signature=adhoc' || fail "Expected ad hoc signing only: $signature"
    codesign --verify --strict "$binary"
    echo 'Verified the ad hoc Mach-O signature.' ;;
esac

temporary_root=$(mktemp -d)
server_pid=''
cleanup() {
  if [ -n "$server_pid" ]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf -- "$temporary_root"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# Do not publish to a LAN or access the operator's profile during a release check.
export HOME="$temporary_root" XDG_CONFIG_HOME="$temporary_root"
node scripts/verifyStandaloneSkill.mjs "$binary" "$skill"
"$binary" --port "$port" --workspace "$temporary_root/workspace" --no-open --no-playout \
  >"$temporary_root/server.log" 2>&1 &
server_pid=$!

url="http://127.0.0.1:$port"
attempt=0
until curl -fs --max-time 2 "$url/health" >"$temporary_root/health.json"; do
  attempt=$((attempt + 1))
  if ! kill -0 "$server_pid" 2>/dev/null || [ "$attempt" -ge 50 ]; then
    cat "$temporary_root/server.log" >&2
    fail "Standalone startup failed on $url."
  fi
  sleep 0.2
done
curl -fsS --max-time 10 "$url/" >"$temporary_root/editor.html"
grep -Fq '<title>OGraf Studio</title>' "$temporary_root/editor.html" || fail 'Editor was not served.'
curl -fsS --max-time 10 "$url/mcp" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"release-check","version":"1.0.0"}}}' \
  >"$temporary_root/mcp.txt"

node --input-type=module - "$temporary_root" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = process.argv[2];
const read = (name) => readFileSync(join(root, name), 'utf8');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const health = JSON.parse(read('health.json'));
assert.equal(health.ok, true);
assert.equal(realpathSync(health.workspaceRoot), realpathSync(resolve(root, 'workspace')), 'Another process answered /health');

const log = read('server.log');
assert.ok(log.includes(`OGraf Studio ${version} standalone server`));
assert.ok(log.includes('https://github.com/zerodensity/ograf-studio'));
const body = read('mcp.txt');
const data = body.split(/\r?\n/).find(line => line.startsWith('data:'));
const result = JSON.parse(data ? data.slice(5) : body);
assert.equal(result.id, 1);
assert.equal(result.result?.serverInfo?.name, 'ograf-editor');
assert.equal(result.result.serverInfo.version, version, 'Unexpected MCP version');
console.log(`Verified OGraf Studio ${version} health, editor and MCP.`);
JS
printf '%s standalone smoke test passed.\n' "$host"
