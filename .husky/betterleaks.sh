#!/usr/bin/env sh
# Scans staged changes for secrets with betterleaks before each commit.
# CI runs gitleaks instead (docs/security_plan.md → Repository and licensing).

if ! command -v betterleaks >/dev/null 2>&1; then
  echo "WARNING: betterleaks is not installed, so staged changes were not scanned for secrets (CI still runs gitleaks)." >&2
  echo "Commit not successful!" >&2
  echo "Install it with: brew install betterleaks" >&2
  exit 1
fi

case "$(betterleaks version 2>/dev/null)" in
  1.*)
    betterleaks git --pre-commit --staged --redact --no-banner --verbose
    ;;
  *)
    # v2 dropped --pre-commit/--staged; staged changes are piped in as a patch instead.
    git diff --cached --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ |
      betterleaks stdin --git-diff --redact
    ;;
esac
