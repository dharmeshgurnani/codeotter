import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReviewPage } from "./review-page";

afterEach(() => vi.unstubAllGlobals());

it("replaces the running review with the finished one and its saved transcript", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const state = (summary: string) => ({ pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary, verdict: "approve", scores: {}, findings: [], walkthrough: [] } });
  const replies = [
    { ...state(""), pending: { narrative: true, scores: true } },
    { ...state("Adds add()."), transcript: [{ type: "text", text: "Reading the change" }, { type: "end", steps: 1 }] },
  ];
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).startsWith("/api/score") ? (replies.length > 1 ? replies.shift() : replies[0]) : [])));
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("Reviewing in progress…")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText("Adds add().")).toBeInTheDocument(), { timeout: 4000 });
  expect(screen.getByText("Reading the change")).toBeInTheDocument();
  expect(screen.queryByText("Reviewing in progress…")).toBeNull();
});

it("links Manage rules in Settings in-app, only for accounts that can open it", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const finding = { file: "math.js", line: 1, severity: "medium", title: "Off by one", detail: "Wrong bound." };
  const reply = { pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary: "Adds add().", verdict: "approve", scores: {}, findings: [finding], walkthrough: [] } };
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).startsWith("/api/score") ? reply : [])));
  const go = vi.fn();
  const { unmount } = render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} go={go} />);
  expect(await screen.findByText("Off by one")).toBeInTheDocument();
  expect(screen.queryByText("Manage rules in Settings →")).toBeNull();
  unmount();
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} go={go} canManageRules />);
  fireEvent.click(await screen.findByText("Manage rules in Settings →"));
  expect(go).toHaveBeenCalledWith("/settings/repos");
});

it("keeps polling a running review through a gateway error and offers Retry after a failure", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const state = (summary: string) => ({ pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary, verdict: "approve", scores: {}, findings: [], walkthrough: [] } });
  const replies = [
    () => Response.json({ ...state(""), pending: { narrative: true, scores: true } }),
    () => new Response("Bad Gateway", { status: 502 }),
    () => Response.json({ error: "Model failed" }, { status: 500 }),
    () => Response.json(state("Adds add().")),
  ];
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input).startsWith("/api/score") ? (replies.length > 1 ? replies.shift()! : replies[0])() : Response.json([])));
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("Reviewing in progress…")).toBeInTheDocument();
  expect(await screen.findByText("Model failed", {}, { timeout: 5000 })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Adds add().")).toBeInTheDocument();
  expect(screen.queryByText("Model failed")).toBeNull();
}, 10000);

it("sends one forced request per re-run and shows its reply", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const state = (summary: string) => ({ pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary, verdict: "approve", scores: {}, findings: [], walkthrough: [] } });
  const scoreCalls: string[] = [];
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (!String(input).startsWith("/api/score")) return Response.json([]);
    scoreCalls.push(String(input));
    return Response.json(state(String(input).includes("force=1") ? "Second look." : "First look."));
  }));
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("First look.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Re-run AI review" }));
  expect(await screen.findByText("Second look.")).toBeInTheDocument();
  expect(scoreCalls.slice(1).map((u) => [new URLSearchParams(u.split("?")[1]).get("force"), new URLSearchParams(u.split("?")[1]).get("part")])).toEqual([["1", "llm"]]);
});

it("draws the server's blast radius graph, and nothing without one", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const reply = { pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary: "Adds add().", verdict: "approve", scores: {}, findings: [], walkthrough: [] } };
  const blastGraph = 'flowchart LR\n  classDef pr fill:#111c2d\n  PR["PR #9: fix -> main<br/>1 file(s)"]:::pr\n  RC0["🔗 acme/web<br/>cart.ts:7 uses add"]:::related\n  PR -.->|add| RC0';
  let body: object = { ...reply, blastGraph };
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).startsWith("/api/score") ? body : [])));
  const { unmount } = render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("(2 nodes · 1 edges)")).toBeInTheDocument();
  unmount();
  body = reply;
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("Adds add().")).toBeInTheDocument();
  expect(screen.queryByText(/BLAST RADIUS GRAPH/)).toBeNull();
});

it("shows why posting to the pull request failed", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const reply = { pr, blast: { score: 10, hotspots: [], areas: [] }, gates: [], commentError: "Listing PR comments: 403", review: { summary: "Adds add().", verdict: "approve", scores: {}, findings: [], walkthrough: [] } };
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).startsWith("/api/score") ? reply : [])));
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("Listing PR comments: 403")).toBeInTheDocument();
  expect(screen.getByText("Adds add().")).toBeInTheDocument();
});

it("shows the translation of a review in place of its English text", async () => {
  const url = "https://github.com/acme/api/pull/9";
  const pr = { number: 9, title: "Add arithmetic", url, body: "", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", additions: 1, deletions: 0, changedFiles: 1, files: [{ path: "math.js", additions: 1, deletions: 0 }], commits: [] };
  const finding = { file: "math.js", line: 1, severity: "medium", title: "Off by one", detail: "Wrong bound.", translation: { title: "[hi-IN] Off by one", detail: "[hi-IN] Wrong bound." } };
  const body = { pr, at: "1", blast: { score: 10, hotspots: [], areas: [] }, gates: [], review: { summary: "Adds a sum.", translation: { language: "hi-IN", summary: "[hi-IN] Adds a sum." }, verdict: "approve", scores: {}, findings: [finding], walkthrough: [{ file: "math.js", change: "New.", translation: "[hi-IN] New." }] } };
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(String(input).startsWith("/api/score") ? body : [])));
  render(<ReviewPage pr={url} repo="" force="" org="acme" forgeUrls={{}} onDone={() => {}} />);
  expect(await screen.findByText("[hi-IN] Adds a sum.")).toBeInTheDocument();
  expect(screen.getByText("[hi-IN] Off by one")).toBeInTheDocument();
  expect(screen.getByText("[hi-IN] Wrong bound.")).toBeInTheDocument();
  for (const english of ["Adds a sum.", "Off by one", "Wrong bound."]) expect(screen.queryByText(english)).toBeNull();
});
