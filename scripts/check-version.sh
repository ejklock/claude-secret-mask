#!/usr/bin/env bash
#
# check-version.sh TAG — decide whether TAG may release this repository.
#
# The one version lives in Cargo.toml under [workspace.package]. The plugin manifest, the root
# package.json and the shim's SECRET_MASK_VERSION line must carry the same one, because the
# shim downloads the release of the version it pins.
#
# Exit: 0 = TAG is v plus the version in all four files
#       1 = TAG is well formed but a file differs (one line names the file and both values)
#       2 = TAG is missing or not vMAJOR.MINOR.PATCH (one line)

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tag="${1:-}"

if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  printf 'usage: check-version.sh vMAJOR.MINOR.PATCH (got "%s")\n' "$tag" >&2
  exit 2
fi

# refuse_unless_equal FILE VERSION: one line and exit 1 when FILE's version is not TAG's.
refuse_unless_equal() {
  if [[ "$tag" != "v$2" ]]; then
    printf 'tag %s does not match %s version "%s"\n' "$tag" "$1" "$2" >&2
    exit 1
  fi
}

refuse_unless_equal Cargo.toml "$(awk '
  /^\[/ { in_section = ($0 == "[workspace.package]") }
  in_section && /^version[[:space:]]*=/ { gsub(/^[^"]*"|".*$/, ""); print; exit }
' "$root/Cargo.toml")"
refuse_unless_equal .claude-plugin/plugin.json "$(jq -r '.version // ""' "$root/.claude-plugin/plugin.json")"
refuse_unless_equal package.json "$(jq -r '.version // ""' "$root/package.json")"
refuse_unless_equal bin/secret-mask-shim "$(awk -F'"' '/^SECRET_MASK_VERSION=/ { print $2; exit }' "$root/bin/secret-mask-shim")"
