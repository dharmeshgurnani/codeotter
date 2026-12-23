#!/usr/bin/env bash
# Builds the throwaway repo the README GIF is recorded in: one commit with a guarded
# setPath() helper, then a working-tree change that drops the prototype-pollution guard
# (the same bug class as lodash's zipObjectDeep fix, #4759).
set -euo pipefail
dir="${1:-$HOME/otter-demo}"
rm -rf "$dir" && mkdir -p "$dir/src" && cd "$dir"
git init -q
git config core.autocrlf false
cat > src/set-path.js <<'JS'
// Sets a nested value from a dotted path, e.g. setPath(cfg, "db.pool.max", 10).
export function setPath(target, path, value) {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") return target;
    node = node[key] ??= {};
  }
  node[keys.at(-1)] = value;
  return target;
}
JS
cat > AGENTS.md <<'MD'
# Rules
- Never write user-controlled keys such as `__proto__`, `constructor` or `prototype` into objects.
MD
git add . && git -c user.name=demo -c user.email=demo@example.com commit -qm "Add setPath helper"
cat > src/set-path.js <<'JS'
// Sets a nested value from a dotted path, e.g. setPath(cfg, "db.pool.max", 10).
export function setPath(target, path, value) {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    node = node[key] ??= {};
  }
  node[keys.at(-1)] = value;
  return target;
}
JS
