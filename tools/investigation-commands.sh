# Source this fixed launcher in a trusted solution's Bash setup.
# Register a solution's read-only inspection commands with builtin aliases.
# Bash expands aliases in interactive shells; use m.investigation.inspect in scripts.
MOGWAI_INVESTIGATION_TOOL=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/investigation.py

m.investigation.inspect() {
    python3 -E -s "$MOGWAI_INVESTIGATION_TOOL" "$@"
}

m.investigation.register() {
    [[ $# == 2 && $1 =~ ^[[:alnum:]_.]+$ ]] || return 2
    local cmd quoted
    printf -v quoted '%q' "$2"
    for cmd in stat tail coverage search; do
        alias "$1.$cmd=m.investigation.inspect $quoted $cmd"
    done
}
