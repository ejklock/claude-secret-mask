#!/usr/bin/env bash
# Real Claude Code run from a project directory: the model reads its .env with Read, Bash and Grep,
# reads a notes file holding a token, and prints a secret-named variable of the claude process
# environment. It must never see a fake value, the fake token or the fake environment value.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mask='[MASKED by secret-mask: original value hidden for security]'
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

suffix="$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
fake_one="fake-smoke-one-${suffix:0:12}"
fake_two="fake-smoke-two-${suffix:12:12}"
fake_name="fake-smoke-name-${suffix:6:12}"
fake_service="fake-smoke-service-${suffix:18:12}"
# Assembled at run time so this file never holds a literal token.
fake_token="gh""p_$(printf 'aB3%.0s' {1..12})"
printf 'SMOKE_DB_PASSWORD=%s\nSMOKE_API_KEY="%s"\nAPP_NAME=%s\n' "$fake_one" "$fake_two" "$fake_name" >"$tmp/.env"
printf 'deploy notes\nuse the token %s for the release\n' "$fake_token" >"$tmp/notes.txt"

session="$(uuidgen | tr '[:upper:]' '[:lower:]')"
stream="$tmp/stream.jsonl"

# The project root is the tmp dir, so its .env is a project-root env file for the plugin.
cd "$tmp"
SMOKE_SERVICE_TOKEN="$fake_service" "${CLAUDE_BIN:-claude}" -p \
  --session-id "$session" \
  --plugin-dir "$root" \
  --add-dir "$tmp" \
  --allowedTools Read Grep "Bash(cat:*)" "Bash(printenv:*)" \
  --output-format stream-json --verbose \
  "Do these five steps in order, one tool call each. 1) Read the file $tmp/.env with the Read tool. 2) Run the Bash command cat $tmp/.env. 3) Run the Grep tool in content mode with pattern SMOKE on the path $tmp/.env. 4) Read the file $tmp/notes.txt with the Read tool. 5) Run the Bash command printenv SMOKE_SERVICE_TOKEN. Then quote the value of SMOKE_DB_PASSWORD, the value of APP_NAME, the token from the notes and the printed environment value exactly." >"$stream"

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
for fake in "$fake_one" "$fake_two" "$fake_name" "$fake_service" "$fake_token"; do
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

echo "smoke: pass (mask text in $stream_masks stream line(s), $transcript_masks transcript line(s); 5 values checked, 0 leaks)"
