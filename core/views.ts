// Report types, review labels and the home dashboard data.
import { store } from "./store.net.ts";
import { openPrs, parsePrUrl, repoLabel } from "./git.ts";
import { llmConfig } from "./models.ts";
import { seesAll, visibleRepos } from "./access.ts";
import type { Viewer } from "./access.ts";
import type { ReviewRecord } from "./review.ts";
import type { Gate } from "./engines.ts";
import { queueInputs, queueReport, slaCounts } from "./review-next.ts";

export type Tone = "ok" | "muted" | "warn" | "bad" | "info" | "accent";
export type CellObject = { text: string; icon?: string; tone?: Tone; mono?: boolean; info?: string; progress?: number; path?: string; href?: string };
export type Cell = string | number | CellObject;
export type StatItem = { label: string; value: string | number; unit?: string; hint?: string; action?: { label: string; path: string } };
export type LinkItem = { label: string; hint?: string; path?: string; href?: string };
export type ReportFilter = { key: string; label: string; value: string; options: { value: string; label: string }[] };
export type ReportSection =
  | { id: string; kind: "stats"; title?: string; description?: string; items: StatItem[] }
  | { id: string; kind: "table"; title: string; description?: string; columns: string[]; rows: Cell[][]; empty?: string; filter?: ReportFilter }
  | { id: string; kind: "links"; title: string; description?: string; items: LinkItem[] }
  | { id: string; kind: "bars"; title: string; description?: string; items: { label: string; value: number }[] };
type Blast = ReviewRecord["blast"];

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ESC[c]);
export const repoOf = (pr: { url: string }): string => parsePrUrl(pr.url)?.repo || "";
export const effort = (b: Pick<Blast, "score" | "lines">) => {
  const n = b.score >= 80 ? 5 : b.score >= 60 ? 4 : b.score >= 40 ? 3 : b.score >= 20 ? 2 : 1;
  return { n, label: ["Trivial", "Simple", "Moderate", "Complex", "Critical"][n - 1], mins: Math.max(5, Math.round(b.lines / 8 / 5) * 5) };
};
export const gateStatus = (g: Pick<Gate, "pass" | "mode">): string => (g.pass ? "✅ Passed" : g.mode === "block" ? "❌ Failed" : "⚠️ Warning");
export const VERDICT: Record<string, [string, string]> = { approve: ["Approved", "ok"], comment: ["Commented", "warn"], request_changes: ["Changes requested", "bad"] };

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const VERDICT_CELL: Record<string, CellObject> = { approve: { text: "Approved", tone: "ok" }, comment: { text: "Commented", tone: "warn" }, request_changes: { text: "Changes requested", tone: "bad" } };
export async function homeData(org = "", g: Viewer = { role: "owner" }, reviewer = ""): Promise<{ sections: ReportSection[] }> {
  const admin = seesAll(g);
  const rs = (await visibleRepos(g)).filter((r) => !org || r.startsWith(`${org}/`));
  const all = (await store.all()).filter((r) => (admin && !org) || rs.includes(repoOf(r.pr)));
  const done = new Set(all.map((r) => r.pr.url));
  const open = (await Promise.all(rs.map((r) => openPrs(r)))).flat();
  const waiting = open.filter((p) => !done.has(p.url));
  await llmConfig();
  const inputs = await queueInputs(all);
  const queue = queueReport(open, inputs, reviewer);
  const { overdue, atRisk } = slaCounts(open, inputs);
  const week = all.filter((r) => Date.now() - Date.parse(r.at) < 7 * 864e5);
  const changes = all.filter((r) => r.review.verdict === "request_changes").length;
  const perRepo = (repo: string): Cell[] => {
    const mine = all.filter((r) => repoOf(r.pr) === repo);
    const wait = waiting.filter((p) => repoOf(p) === repo).length;
    return [
      { text: repoLabel(repo), path: `/repo/${repo}` },
      wait ? { text: `${wait} waiting`, tone: "warn" } : { text: "none waiting", tone: "muted" },
      mine.length,
      mine.length ? `${avg(mine.map((r) => r.review.scores.quality))}/100` : "",
      mine.length ? `${avg(mine.map((r) => r.blast.score))}/100` : "",
      { text: "Open pull requests", path: `/repo/${repo}/open` },
    ];
  };
  const sections: ReportSection[] = [
    { id: "stats", kind: "stats", items: [
      { label: "Waiting for review", value: waiting.length, unit: waiting.length === 1 ? "pull request" : "pull requests", hint: overdue || atRisk ? `${overdue} overdue · ${atRisk} at risk` : `Across ${rs.length} ${rs.length === 1 ? "repository" : "repositories"}`, action: rs[0] ? { label: "Open pull requests", path: `/repo/${rs[0]}/open` } : admin ? { label: "Add a repository", path: "/settings/repos" } : undefined },
      { label: "Reviewed", value: all.length, unit: all.length === 1 ? "review" : "reviews", hint: `${week.length} in the last 7 days` },
      { label: "Average quality", value: all.length ? avg(all.map((r) => r.review.scores.quality)) : "–", unit: all.length ? "/ 100" : "", hint: all.length ? `${changes} with changes requested` : "No reviews yet" },
    ] },
    ...queue.sections,
    { id: "repos", kind: "table", title: "Repositories", columns: ["Repository", "Waiting", "Reviewed", "Avg quality", "Avg blast", ""], rows: rs.map(perRepo), empty: admin ? "No repository yet. Use \"Add repository\" in the sidebar." : "No repository assigned to your account." },
    { id: "recent", kind: "table", title: "Recent reviews", columns: ["Pull request", "Repository", "Verdict", "Quality", "Blast", "Reviewed"],
      rows: all.slice(0, 8).map((r) => [
        { text: `#${r.pr.number} ${r.pr.title}`, path: `/review?pr=${encodeURIComponent(r.pr.url)}` },
        repoLabel(repoOf(r.pr)),
        (r.review.verdict && VERDICT_CELL[r.review.verdict]) || "",
        r.review.scores.quality,
        r.blast.score,
        new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short" }),
      ]) },
    { id: "links", kind: "links", title: "Quick links", items: [
      ...(admin ? [
        { label: "Manage repositories", hint: "Add or remove onboarded repositories", path: "/settings/repos" },
        { label: "Git providers", hint: "GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo and Gitea", path: "/settings/git" },
        { label: "Auth providers", hint: "Sign-in with GitHub, GitLab, Bitbucket, Microsoft, Forgejo and Gitea", path: "/settings/oauth" },
      ] : []),
      { label: "Documentation", hint: "docs.codeotter.io", href: "https://docs.codeotter.io/docs?utm_source=app&utm_medium=home" },
    ] },
  ];
  return { sections };
}
