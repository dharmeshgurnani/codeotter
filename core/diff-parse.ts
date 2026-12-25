// Reads unified diffs: the only file that tells a file header from a hunk line.
export interface DiffHunk { header: string; old: number; oldN: number; new: number; newN: number; heading: string; lines: string[]; }
export interface ParsedDiffFile { file: string; parts: (string | DiffHunk)[]; }
export type DiffStat = { path: string; additions: number; deletions: number };

// <diff-parse>
const headerPath = (line: string, side: "a" | "b"): string => {
  const path = line.slice(4).split("\t")[0].trim();
  return path === "/dev/null" ? "" : path.replace(side === "a" ? /^a\// : /^b\//, "");
};
/** The new path when lines `i` and `i + 1` are a `---` / `+++` file header ("" for a deleted file), else null. */
export const fileHeaderAt = (lines: readonly string[], i: number): string | null =>
  lines[i]?.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ") ? headerPath(lines[i + 1], "b") : null;
export const hunksOf = (f: ParsedDiffFile): DiffHunk[] => f.parts.filter((p): p is DiffHunk => typeof p === "object");
export function parseDiff(diff: string): ParsedDiffFile[] {
  const files: ParsedDiffFile[] = [];
  let f: ParsedDiffFile | null = null;
  let h: DiffHunk | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  const lines = String(diff || "").replace(/\r\n?/g, "\n").split("\n");
  for (const [i, line] of lines.entries()) {
    if (line.startsWith("diff --git ")) { h = null; f = { file: (line.match(/ b\/(.+)$/) || [])[1] || "", parts: [line] }; files.push(f); continue; }
    if (!f) { f = { file: "", parts: [] }; files.push(f); }
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (m && m.slice(1, 5).every((n) => n === undefined || Number.isSafeInteger(+n))) {
      h = { header: line, old: +m[1], oldN: +(m[2] ?? 1), new: +m[3], newN: +(m[4] ?? 1), heading: m[5], lines: [] };
      oldLeft = h.oldN;
      newLeft = h.newN;
      f.parts.push(h);
      continue;
    }
    const ended = oldLeft <= 0 && newLeft <= 0;
    if (h && ended && fileHeaderAt(lines, i) !== null) { h = null; f = { file: "", parts: [] }; files.push(f); }
    const text = h && !ended && line === "" && /^[ +\-\\]/.test(lines[i + 1] || "") ? " " : line;
    if (h && /^[ +\-\\]/.test(text)) {
      if (text[0] === " " || text[0] === "-") oldLeft--;
      if (text[0] === " " || text[0] === "+") newLeft--;
      h.lines.push(text);
      continue;
    }
    h = null;
    if (line.startsWith("+++ ")) f.file = headerPath(line, "b") || f.file;
    else if (line.startsWith("--- ")) f.file ||= headerPath(line, "a");
    f.parts.push(line);
  }
  return files;
}
export const countLines = (f: ParsedDiffFile, sign: "+" | "-"): number => hunksOf(f).reduce((n, h) => n + h.lines.filter((l) => l[0] === sign).length, 0);
export const diffStats = (diff: string): DiffStat[] => parseDiff(diff).filter((f) => f.file).map((f) => ({ path: f.file, additions: countLines(f, "+"), deletions: countLines(f, "-") }));
/** The added lines of a patch fragment that may carry file headers but no hunk header. */
export function addedLines(fragment: string): string[] {
  const lines = fragment.split("\n");
  return lines.filter((l, i) => l.startsWith("+") && fileHeaderAt(lines, i - 1) === null).map((l) => l.slice(1));
}
/** The text of a finding's detail that comes before the diff hunk appended to it. */
export const beforeHunk = (detail: string): string => detail.split("\n\n@@")[0];
// </diff-parse>
