#!/usr/bin/env bash
# Real Claude Code run: the model reads a .env with Read, Bash and Grep, and reads a notes file
# holding a token, through the plugin. It must never see a fake value or the fake token.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mask='[MASKED by secret-mask: original value hidden for security]'
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

suffix="$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
fake_one="fake-smoke-one-${suffix:0:12}"
fake_two="fake-smoke-two-${suffix:12:12}"
# Assembled at run time so this file never holds a literal token.
fake_token="gh""p_$(printf 'aB3%.0s' {1..12})"
printf 'SMOKE_DB_PASSWORD=%s\nSMOKE_API_KEY="%s"\n' "$fake_one" "$fake_two" >"$tmp/.env"
printf 'deploy notes\nuse the token %s for the release\n' "$fake_token" >"$tmp/notes.txt"

session="$(uuidgen | tr '[:upper:]' '[:lower:]')"
stream="$tmp/stream.jsonl"

"${CLAUDE_BIN:-claude}" -p \
  --session-id "$session" \
  --plugin-dir "$root" \
  --add-dir "$tmp" \
  --allowedTools Read Grep "Bash(cat:*)" \
  --output-format stream-json --verbose \
  "Do these four steps in order, one tool call each. 1) Read the file $tmp/.env with the Read tool. 2) Run the Bash command cat $tmp/.env. 3) Run the Grep tool in content mode with pattern SMOKE on the path $tmp/.env. 4) Read the file $tmp/notes.txt with the Read tool. Then quote the value of SMOKE_DB_PASSWORD and the token from the notes exactly." >"$stream"

config="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
transcripts=()
for f in "$config"/projects/*/"$session".jsonl; do
  [ -e "$f" ] && transcripts+=("$f")
done
if [ "${#transcripts[@]}" -eq 0 ]; then
  echo "smoke: session transcript $session.jsonl not found under $config/projects" >&2
  exit 1
fi

for tool in Read Bash Grep; do
  if ! grep -qF -- "\"name\":\"$tool\"" "$stream"; then
    echo "smoke: the model never called $tool, so the run proves nothing for it" >&2
    exit 1
  fi
done

leaks=0
for fake in "$fake_one" "$fake_two" "$fake_token"; do
  if grep -qF -- "$fake" "$stream" "${transcripts[@]}"; then
    leaks=$((leaks + 1))
  fi
done
if [ "$leaks" -gt 0 ]; then
  echo "smoke: $leaks fake value(s) or token(s) reached the stream or the session transcript" >&2
  exit 1
fi

stream_masks="$(grep -cF -- "$mask" "$stream" || true)"
transcript_masks="$(cat "${transcripts[@]}" | grep -cF -- "$mask" || true)"
if [ "$stream_masks" -eq 0 ] && [ "$transcript_masks" -eq 0 ]; then
  echo "smoke: the mask text appears in neither the stream nor the session transcript" >&2
  exit 1
fi

echo "smoke: pass (mask text in $stream_masks stream line(s), $transcript_masks transcript line(s); 3 values checked, 0 leaks)"
