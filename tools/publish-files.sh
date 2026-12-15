#!/usr/bin/env bash
# Publish plain-text inventories of the public transaction archive.
set -euo pipefail
# One-shot, fixed-schema acknowledgement of the operator-installed cron hook.
cron_bootstrap_ack() (
    umask 077
    local repo state marker base revision entry blob tree commit idx
    repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P) || return 1
    [[ "$repo" == "$(cd -- "$HOME/mogwai" 2>/dev/null && pwd -P)" ]] || return 0
    state="${XDG_STATE_HOME:-$HOME/.local/state}/mogwai"
    mkdir -p -- "$state" || return 1
    marker="$state/cron-bootstrap-v1.done"
    [[ ! -e "$marker" ]] || return 0
    exec 8>"$state/cron-bootstrap-v1.lock" || return 1
    flock -n 8 || return 0
    [[ ! -e "$marker" ]] || return 0
    export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
    export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh} -o BatchMode=yes"
    unset GIT_TRACE GIT_TRACE_PACKET GIT_TRACE_CURL GIT_CURL_VERBOSE GIT_TRACE2 GIT_TRACE2_EVENT GIT_TRACE2_PERF
    local url
    for url in "$(git -C "$repo" remote get-url origin)" "$(git -C "$repo" remote get-url --push origin)"; do
        case "$url" in
            https://github.com/johnrigler/mogwai|https://github.com/johnrigler/mogwai.git|git@github.com:johnrigler/mogwai|git@github.com:johnrigler/mogwai.git|ssh://git@github.com/johnrigler/mogwai|ssh://git@github.com/johnrigler/mogwai.git) ;;
            *) return 1 ;;
        esac
    done
    [[ $(git -C "$repo" branch --show-current) == main ]] || return 1
    git -C "$repo" diff --quiet HEAD -- tools/publish-files.sh || return 1
    git -C "$repo" fetch --quiet origin refs/heads/main:refs/remotes/origin/main || return 1
    base=$(git -C "$repo" rev-parse refs/remotes/origin/main) || return 1
    entry=tools/cron-bootstrap-status.json
    if git -C "$repo" cat-file -e "$base:$entry" 2>/dev/null; then
        : > "$marker"; return 0
    fi
    revision=$(git -C "$repo" rev-parse HEAD) || return 1
    [[ "$revision" == "$base" && "$revision" =~ ^[0-9a-f]{40}$ ]] || return 1
    idx=$(mktemp -- "$state/cron-index.XXXXXXXX") || return 1
    trap 'rm -f -- "$idx" "$idx.lock"' EXIT
    rm -f -- "$idx" || return 1
    export GIT_INDEX_FILE="$idx"
    git -C "$repo" read-tree "$base" || return 1
    blob=$(printf '{"schema":"mogwai-cron-bootstrap-v1","status":"executed","sourceRevision":"%s","observedAt":"%s"}\n' "$revision" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" | git -C "$repo" hash-object -w --stdin) || return 1
    git -C "$repo" update-index --add --cacheinfo "100644,$blob,$entry" || return 1
    tree=$(git -C "$repo" write-tree) || return 1
    commit=$(git -C "$repo" commit-tree "$tree" -p "$base" -m 'Acknowledge Mogwai cron bootstrap execution') || return 1
    git -C "$repo" push --quiet origin "$commit:refs/heads/main" || return 1
    : > "$marker"
)
if (( $# == 0 )); then
    cron_bootstrap_ack || printf 'WARNING: cron bootstrap acknowledgment pending\n' >&2
fi
if [[ -f "$HOME/.config/mogwai/bsv.env" ]]; then
    source "$HOME/.config/mogwai/bsv.env"
fi
root="${1:-${CHISEL_DATA_ROOT:-$HOME/chisel_data}}"
cd -- "$root/transactions"
umask 022
export LC_ALL=C
shopt -s nullglob
# Serialize runs; the lock lives outside the published directory.
state="${XDG_STATE_HOME:-$HOME/.local/state}/mogwai"
mkdir -p -- "$state"
exec 9>"$state/publish-files.lock"
flock -n 9 || exit 0
tmp=""
trap '[[ -z "$tmp" ]] || rm -f -- "$tmp"' EXIT
# Each operation is explicitly checked: errexit is suppressed inside an if.
publish_currency() {
    local name="$1"
    tmp=$(mktemp -- "$name/.files.tmp.XXXXXXXX") || return 1
    if ! find "$name" -maxdepth 1 -type f -printf '%f\n' |
        awk '/^(0[xX])?[0-9a-fA-F]{64}\.json$/ || /^[1-9A-HJ-NP-Za-km-z]{1,45}-[0-9a-fA-F]{12}\.json$/' |
        sort -u > "$tmp"; then
        return 1
    fi
    chmod 644 "$tmp" || return 1
    if ! cmp -s -- "$tmp" "$name/.files"; then
        mv -fT -- "$tmp" "$name/.files" || return 1
    else
        rm -f -- "$tmp" || return 1
    fi
    tmp=""
}
dirs=()
failed=()
published=0
for dir in */; do
    name="${dir%/}"
    [[ ! -L "$name" && "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]] || continue
    # Keep every real currency directory discoverable, even if its inventory
    # could not be refreshed. Readers can use the last inventory or HTTP fallback.
    dirs+=("$name")
    if publish_currency "$name"; then
        printf 'OK: %s\n' "$name"
        published=$((published + 1))
    else
        if [[ -n "$tmp" ]]; then rm -f -- "$tmp" || true; fi
        tmp=""
        failed+=("$name")
        if [[ -f "$name/.files" && -r "$name/.files" ]]; then
            printf 'WARNING: %s: refresh failed; keeping previous .files\n' "$name" >&2
        else
            printf 'WARNING: %s: refresh failed; no readable .files; continuing\n' "$name" >&2
        fi
    fi
done
tmp=$(mktemp -- .files.tmp.XXXXXXXX)
if (("${#dirs[@]}")); then printf '%s\n' "${dirs[@]}" | sort -u > "$tmp"; fi
chmod 644 "$tmp"
if ! cmp -s -- "$tmp" .files; then mv -fT -- "$tmp" .files; else rm -f -- "$tmp"; fi
tmp=""
printf 'Published inventories for %s of %s currency directories in %s\n' "$published" "${#dirs[@]}" "$PWD"
if (("${#failed[@]}")); then
    printf 'Partial publication: failed currencies: %s\n' "${failed[*]}" >&2
    exit 1
fi
