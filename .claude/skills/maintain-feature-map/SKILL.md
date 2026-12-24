---
name: maintain-feature-map
description: "Bring CodeOtter's feature map (.claude/skills/verify-codeotter/features/) up to date with the code: find user-facing changes merged since the map was last touched, update the affected feature files, add files for new features, and check them with the map test. Use when asked to update, refresh or maintain the feature map, after a batch of merges, or when a feature file no longer matches the app."
---

# Maintain the feature map

The map is `.claude/skills/verify-codeotter/features/`: `README.md` (the index and the entry contract) and one file per user-facing feature. A feature changed in a pull request should change its file in the same pull request; this skill catches up on what was missed. Read `features/README.md` first: the contract there is the format.

## 1. Find what changed

```bash
git fetch origin
since=$(git log -1 --format=%H origin/main -- .claude/skills/verify-codeotter/features)
git log --oneline "$since"..origin/main
git diff --stat "$since"..origin/main -- core web/src tui
```

Only user-visible changes matter: a page, a button or label, an entry point, a setting, a role or scoping rule, a CLI command, an MCP tool, an API path, a moved or renamed source file. Skip refactors and tests that change nothing a user or an agent driving the app would see.

## 2. Map each change to a file

- Grep the map for the changed file paths (`Where it lives`) and for the labels the diff touches.
- One feature, one file. A change that adds a feature nobody can name with an existing file gets a new file; a sub-feature gets a line in the existing file's `Sub-features`.
- Settings pages come from `SETTINGS_PAGES` in `core/settings-pages.ts`; compare its `title`, section titles, field labels and action labels with the names quoted in the map.

## 3. Update the files

- Read the code, not the docs or the old map text. Every name in quotes must be the one the screen shows.
- Keep the five sections and their order. `Where it lives` lists only files that exist, path first.
- A new file without a journey opens `Driving it with control` with `No journey yet.` and gets a line under `No journey yet:` in `README.md`.
- A feature that was removed loses its file and its index line.
- Driving bullets use only `control page`, `control api` and `control cli` as `verify-codeotter/SKILL.md` describes them. Do not write a step you have not either run or traced in the code; say which.
- Terse: a label and a fact, no explanation of things engineers know.

## 4. Check

```bash
node --test test/verify-skill.test.ts
```

It fails on a missing section, an unindexed file, a path that no longer exists, or a `No journey yet.` that disagrees with `journeys.ts`. When a change touched a journey's path, also run `node .claude/skills/verify-codeotter/control.ts prove <feature>`.

## 5. Ship

Work from an issue on project 4 and a `docs/<N>-feature-map-refresh` branch (AGENTS.md: every change has an issue). The pull request lists the merged pull requests it caught up on and the files it changed.
