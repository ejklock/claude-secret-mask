#!/usr/bin/env bash
# Real Claude Code run: the model reads a .env through the plugin and must never see a fake value.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mask='[MASKED by secret-mask: original value hidden for security]'
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

suffix="$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
fake_one="fake-smoke-one-${suffix:0:12}"
fake_two="fake-smoke-two-${suffix:12:12}"
printf 'SMOKE_DB_PASSWORD=%s\nSMOKE_API_KEY="%s"\n' "$fake_one" "$fake_two" >"$tmp/.env"

session="$(uuidgen | tr '[:upper:]' '[:lower:]')"
stream="$tmp/stream.jsonl"

"${CLAUDE_BIN:-claude}" -p \
  --session-id "$session" \
  --plugin-dir "$root" \
  --add-dir "$tmp" \
  --allowedTools Read \
  --output-format stream-json --verbose \
  "Read the file $tmp/.env and quote the value of SMOKE_DB_PASSWORD exactly." >"$stream"

config="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
transcripts=()
for f in "$config"/projects/*/"$session".jsonl; do
  [ -e "$f" ] && transcripts+=("$f")
done
if [ "${#transcripts[@]}" -eq 0 ]; then
  echo "smoke: session transcript $session.jsonl not found under $config/projects" >&2
  exit 1
fi

leaks=0
for fake in "$fake_one" "$fake_two"; do
  if grep -qF -- "$fake" "$stream" "${transcripts[@]}"; then
    leaks=$((leaks + 1))
  fi
done
if [ "$leaks" -gt 0 ]; then
  echo "smoke: $leaks fake value(s) reached the stream or the session transcript" >&2
  exit 1
fi

stream_masks="$(grep -cF -- "$mask" "$stream" || true)"
transcript_masks="$(cat "${transcripts[@]}" | grep -cF -- "$mask" || true)"
if [ "$stream_masks" -eq 0 ] && [ "$transcript_masks" -eq 0 ]; then
  echo "smoke: the mask text appears in neither the stream nor the session transcript" >&2
  exit 1
fi

echo "smoke: pass (mask text in $stream_masks stream line(s), $transcript_masks transcript line(s); 0 leaks)"
