// Model Context Protocol dispatch, tools and prompts.
import { REPO_RE, VERSION } from "./config.ts";
import { S1_GATES, S1_SCORES, customGates } from "./engines.ts";
import { store } from "./store.net.ts";
import { parsePrUrl, validPrUrl } from "./git.ts";
import { reviewConfig } from "./context.ts";
import { repoRules } from "./learned.ts";
import { resolvePr, score, withoutTranscript } from "./review.ts";
import { reviewPrompts } from "./fix.ts";
import { reviewerParam, reviewNext } from "./review-next.ts";
import { assertRepo, checkRepoScope, requestOrg, seesAll, visibleRepos } from "./access.ts";
import { forViewer } from "./related.ts";
import { repoOf } from "./views.ts";
import type { Viewer } from "./access.ts";
import type { ReviewRecord } from "./review.ts";

export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const SUPPORTED_MCP_VERSIONS: readonly string[] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface JsonRpcError { code: number; message: string }
export interface JsonRpcResponse { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: JsonRpcError }

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface McpPromptDef {
  name: string;
  description: string;
  arguments?: { name: string; description: string; required?: boolean }[];
}

type ReviewDiff = (input: { diff: string; title?: string; body?: string }) => Promise<unknown>;

interface LocalMcpOps {
  reviewDiff: ReviewDiff;
  reviewLocal: (input: { staged?: boolean; base?: string; files?: string[]; title?: string; body?: string }) => Promise<unknown>;
  blastRadius: (input: { staged?: boolean; base?: string; files?: string[] }) => Promise<unknown>;
  checkGates: (input: { staged?: boolean; base?: string; files?: string[]; minScore?: number }) => Promise<unknown>;
  reviewPr: (input: { pr: string; repo?: string }) => Promise<unknown>;
}

interface ServerMcpContext { mode: "server"; viewer: Viewer; org: string; reviewDiff: ReviewDiff }
type McpContext = { mode: "local"; ops: LocalMcpOps } | ServerMcpContext;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optString = (v: unknown, name: string, maxLen = 500_000): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw invalidParams(`Invalid params: '${name}' must be a string`);
  if (v.length > maxLen) throw invalidParams(`Invalid params: '${name}' exceeds maximum length (${maxLen})`);
  return v;
};
const optBool = (v: unknown, name: string): boolean | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw invalidParams(`Invalid params: '${name}' must be a boolean`);
  return v;
};
const optNumber = (v: unknown, name: string, min: number, max: number): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw invalidParams(`Invalid params: '${name}' must be a number between ${min} and ${max}`);
  }
  return v;
};
const optStringArray = (v: unknown, name: string, maxItems = 200): string[] | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > maxItems || !v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 500 && !x.includes("\0"))) {
    throw invalidParams(`Invalid params: '${name}' must be an array of non-empty path strings`);
  }
  return v;
};

type RpcParamError = Error & { rpcCode: number };
const isRpcParamError = (e: unknown): e is RpcParamError => e instanceof Error && typeof (e as Partial<RpcParamError>).rpcCode === "number";
const invalidParams = (msg: string): RpcParamError => Object.assign(new Error(msg), { rpcCode: -32602 });

const okText = (data: unknown) => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});
const toolError = (message: string) => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

const diffProps = (verb: string) => ({
  staged: { type: "boolean", description: `${verb} staged changes (git diff --cached)` },
  base: { type: "string", description: "Compare HEAD against this base branch or commit (e.g. main)" },
  files: { type: "array", items: { type: "string" }, description: "Optional file paths to limit the diff" },
});
const PR_PROPS = {
  pr: { type: "string", description: "Canonical pull request URL or PR number" },
  repo: { type: "string", description: "Repository ID (owner/name) when passing a PR number" },
};

const COMMON_TOOLS: McpToolDef[] = [
  {
    name: "codeotter_review_diff",
    description: "Review a unified git diff with CodeOtter's dual-engine reviewer: calibrated System One scores & merge gates (when configured) plus self-checked findings and walkthrough.",
    inputSchema: {
      type: "object",
      properties: {
        diff: { type: "string", description: "Unified git diff content to review" },
        title: { type: "string", description: "Pull request or change title" },
        body: { type: "string", description: "Pull request or change description" },
      },
      required: ["diff"],
    },
  },
  {
    name: "codeotter_get_gates",
    description: "List CodeOtter's pre-merge safety gates, score rubrics, and (when a repository is provided on a server) custom repository checks.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Optional repository ID (e.g. owner/name) to include repository-specific custom checks" },
      },
    },
  },
];

const LOCAL_TOOLS: McpToolDef[] = [
  ...COMMON_TOOLS,
  {
    name: "codeotter_review_local",
    description: "Review local git workspace changes (working tree, staged, or branch diff against a base ref), automatically loading AGENTS.md / CLAUDE.md guidelines and tracing outside callers.",
    inputSchema: {
      type: "object",
      properties: {
        ...diffProps("Review"),
        title: { type: "string", description: "Optional title describing the change" },
        body: { type: "string", description: "Optional description explaining why the change was made" },
      },
    },
  },
  {
    name: "codeotter_blast_radius",
    description: "Compute structural blast radius, sensitive hotspot areas, and outside-diff callers for local git changes without calling an LLM.",
    inputSchema: {
      type: "object",
      properties: diffProps("Inspect"),
    },
  },
  {
    name: "codeotter_check_gates",
    description: "Run CodeOtter pre-merge safety gates on local git changes and return a structured pass/fail verdict against quality threshold and gate failures.",
    inputSchema: {
      type: "object",
      properties: {
        ...diffProps("Check"),
        minScore: { type: "number", description: "Minimum quality score 0-100 required to pass (default: 60)" },
      },
    },
  },
  {
    name: "codeotter_review_pr",
    description: "Fetch and review a pull request by canonical PR URL or PR number in the current repository.",
    inputSchema: {
      type: "object",
      properties: {
        pr: { type: "string", description: "Canonical PR URL or positive PR number" },
        repo: { type: "string", description: "Optional repository ID (owner/name) when passing a PR number" },
      },
      required: ["pr"],
    },
  },
];

const SERVER_TOOLS: McpToolDef[] = [
  ...COMMON_TOOLS,
  {
    name: "codeotter_list_repos",
    description: "List onboarded repositories visible to the signed-in account, scoped to an optional organization.",
    inputSchema: {
      type: "object",
      properties: {
        org: { type: "string", description: "Optional organization scope (defaults to the request ?org= scope)" },
      },
    },
  },
  {
    name: "codeotter_review_next",
    description: "Get the priority-ranked open pull request review queue for the active organization and viewer.",
    inputSchema: {
      type: "object",
      properties: {
        org: { type: "string", description: "Optional organization scope" },
        reviewer: { type: "string", description: "Optional: only pull requests with a pending review request for this login; \"~none\" for those with no reviewer" },
      },
    },
  },
  {
    name: "codeotter_get_review",
    description: "Read the latest stored CodeOtter review (scores, blast radius, gates, findings, walkthrough) for a pull request.",
    inputSchema: {
      type: "object",
      properties: PR_PROPS,
      required: ["pr"],
    },
  },
  {
    name: "codeotter_review_pr",
    description: "Run (or return cached) full CodeOtter dual-engine review for an onboarded pull request.",
    inputSchema: {
      type: "object",
      properties: {
        ...PR_PROPS,
        force: { type: "boolean", description: "Re-run the review even if a cached result exists" },
      },
      required: ["pr"],
    },
  },
  {
    name: "codeotter_get_fix_prompts",
    description: "Get self-contained 'Fix with AI' prompts for every open finding on a stored pull request review.",
    inputSchema: {
      type: "object",
      properties: PR_PROPS,
      required: ["pr"],
    },
  },
  {
    name: "codeotter_get_learned_rules",
    description: "List the team review rules (learnings) of an onboarded repository: rules are active and applied to reviews; suggested are drafts waiting for an admin to accept them, not applied.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Repository ID (e.g. owner/name)" },
      },
      required: ["repo"],
    },
  },
];

const MCP_PROMPTS: McpPromptDef[] = [
  {
    name: "review-changes",
    description: "Run a full CodeOtter review on local git changes and present scores, gates, blast radius, and prioritized fixes.",
    arguments: [
      { name: "base", description: "Optional base branch to diff against (e.g. main)", required: false },
    ],
  },
  {
    name: "pre-merge-gate",
    description: "Verify CodeOtter pre-merge safety gates and blast radius before pushing or opening a pull request.",
    arguments: [
      { name: "base", description: "Optional base branch to diff against (e.g. main)", required: false },
      { name: "minScore", description: "Minimum quality score 0-100 (default 60)", required: false },
    ],
  },
  {
    name: "fix-findings",
    description: "Fetch CodeOtter findings for a pull request and apply minimal, tested fixes for valid issues.",
    arguments: [
      { name: "pr", description: "Pull request URL or number", required: true },
    ],
  },
];

const userPrompt = (description: string, text: string) => ({ description, messages: [{ role: "user", content: { type: "text", text } }] });

function promptMessages(name: string, args: Record<string, string>) {
  if (name === "review-changes") {
    const target = args.base ? `against base branch "${args.base}"` : "in the current git working tree (or staged changes if working tree is clean)";
    return userPrompt(
      "CodeOtter review workflow for local changes",
      `Run a CodeOtter review of the changes ${target}. Call codeotter_review_local (or codeotter_review_diff if working on a remote server), then report:\n1. Quality, correctness risk, blast radius, test coverage, readability, and PR hygiene scores\n2. Any failing pre-merge safety gates\n3. Outside-diff callers or sensitive hotspots affected\n4. Actionable findings ordered by severity, verifying each against the real code before recommending fixes.`,
    );
  }
  if (name === "pre-merge-gate") {
    const base = args.base ? `base="${args.base}"` : "the current branch changes";
    const minScore = args.minScore || "60";
    return userPrompt(
      "Pre-merge safety gate check",
      `Run CodeOtter pre-merge gate checks on ${base} with minScore=${minScore}. Call codeotter_blast_radius and codeotter_check_gates (or codeotter_review_diff). If any gate fails or quality is below ${minScore}, block the push/PR and propose concrete minimal fixes for every blocking issue.`,
    );
  }
  if (name === "fix-findings") {
    const pr = args.pr || "";
    if (!pr) throw invalidParams("Invalid params: prompt 'fix-findings' requires argument 'pr'");
    return userPrompt(
      "Fix CodeOtter PR findings",
      `Retrieve the CodeOtter review and fix prompts for pull request ${pr} using codeotter_get_fix_prompts and codeotter_get_review (or codeotter_review_pr). For each valid finding, verify it against the current branch, make the smallest targeted fix following AGENTS.md / CLAUDE.md, run tests, and summarize what changed per finding.`,
    );
  }
  throw invalidParams(`Unknown prompt: ${name}`);
}

function toolsFor(ctx: McpContext): McpToolDef[] {
  return ctx.mode === "server" ? SERVER_TOOLS : LOCAL_TOOLS;
}

function negotiateVersion(requested: unknown): string {
  if (typeof requested === "string" && SUPPORTED_MCP_VERSIONS.includes(requested)) return requested;
  return MCP_PROTOCOL_VERSION;
}

async function resolveScopedPr(prRef: string, repoHint: string, org: string, viewer: Viewer) {
  const resolved = await resolvePr(prRef, repoHint);
  const parsed = parsePrUrl(resolved.urlGuess);
  if (!parsed?.repo) throw new Error("Invalid pull request URL");
  checkRepoScope(parsed.repo, org);
  await assertRepo(viewer, parsed.repo);
  return { resolved, repo: parsed.repo };
}

type ToolArgs = Record<string, unknown>;
const prArg = (args: ToolArgs): string => {
  const pr = optString(args.pr, "arguments.pr", 500)?.trim();
  if (!pr) throw invalidParams("Invalid params: 'arguments.pr' must be a non-empty string");
  return pr;
};
const repoArg = (args: ToolArgs): string => optString(args.repo, "arguments.repo", 300)?.trim() || "";
const diffArgs = (args: ToolArgs) => ({
  staged: optBool(args.staged, "arguments.staged"),
  base: optString(args.base, "arguments.base", 200),
  files: optStringArray(args.files, "arguments.files"),
});
function scopedOrg(args: ToolArgs, active: string): string {
  const requested = optString(args.org, "arguments.org", 200)?.trim() || "";
  const org = requestOrg(requested || active);
  if (active && requested && requested !== active) throw new Error("Organization is outside the active scope");
  return org;
}
const shownTo = async (viewer: Viewer, r: ReviewRecord): Promise<ReviewRecord> => forViewer(r, seesAll(viewer) ? null : await visibleRepos(viewer));
async function storedReview(args: ToolArgs, ctx: ServerMcpContext): Promise<{ shown: ReviewRecord; repo: string }> {
  const { resolved, repo } = await resolveScopedPr(prArg(args), repoArg(args), ctx.org, ctx.viewer);
  const stored = await store.get(resolved.urlGuess);
  if (!stored) throw new Error(`No stored review found for ${resolved.urlGuess}`);
  return { shown: await shownTo(ctx.viewer, stored), repo };
}

async function callTool(name: string, rawArgs: unknown, ctx: McpContext): Promise<unknown> {
  try {
    return await runTool(name, rawArgs, ctx);
  } catch (err) {
    if (isRpcParamError(err)) throw err;
    return toolError(err instanceof Error ? err.message : String(err));
  }
}

async function runTool(name: string, rawArgs: unknown, ctx: McpContext): Promise<unknown> {
  if (!isObj(rawArgs)) throw invalidParams("Invalid params: 'arguments' must be an object");

  if (name === "codeotter_review_diff") {
    const diff = rawArgs.diff;
    if (typeof diff !== "string") throw invalidParams("Invalid params: 'arguments.diff' must be a string");
    if (!diff.trim()) return toolError("Diff is empty");
    if (diff.length > 900_000) throw invalidParams("Invalid params: 'arguments.diff' exceeds 900KB limit");
    const title = optString(rawArgs.title, "arguments.title", 500);
    const body = optString(rawArgs.body, "arguments.body", 20_000);
    return okText(await (ctx.mode === "server" ? ctx : ctx.ops).reviewDiff({ diff, title, body }));
  }

  if (name === "codeotter_get_gates") {
    const repo = repoArg(rawArgs);
    let custom: ReturnType<typeof customGates> = [];
    if (repo) {
      if (!REPO_RE.test(repo)) throw invalidParams("Invalid params: 'arguments.repo' is not a valid repository ID");
      if (ctx.mode === "server") {
        checkRepoScope(repo, ctx.org);
        await assertRepo(ctx.viewer, repo);
        custom = customGates((await reviewConfig(repo)).checks);
      }
    }
    return okText({ gates: S1_GATES, customChecks: custom, rubrics: S1_SCORES });
  }

  if (ctx.mode === "local") {
    if (name === "codeotter_review_local") {
      const change = diffArgs(rawArgs);
      const title = optString(rawArgs.title, "arguments.title", 500);
      const body = optString(rawArgs.body, "arguments.body", 20_000);
      return okText(await ctx.ops.reviewLocal({ ...change, title, body }));
    }
    if (name === "codeotter_blast_radius") return okText(await ctx.ops.blastRadius(diffArgs(rawArgs)));
    if (name === "codeotter_check_gates") {
      const change = diffArgs(rawArgs);
      const minScore = optNumber(rawArgs.minScore, "arguments.minScore", 0, 100);
      return okText(await ctx.ops.checkGates({ ...change, minScore }));
    }
    if (name === "codeotter_review_pr") {
      const pr = prArg(rawArgs);
      if (!/^\d+$/.test(pr) && !validPrUrl(pr)) {
        throw invalidParams("Invalid params: 'arguments.pr' must be a canonical PR URL or positive PR number");
      }
      const repo = repoArg(rawArgs);
      if (repo && !REPO_RE.test(repo)) throw invalidParams("Invalid params: 'arguments.repo' is not a valid repository ID");
      return okText(await ctx.ops.reviewPr({ pr, repo }));
    }
    throw invalidParams(`Unknown tool: ${name}`);
  }

  if (name === "codeotter_list_repos") {
    const org = scopedOrg(rawArgs, ctx.org);
    const all = await visibleRepos(ctx.viewer);
    const repos = org ? all.filter((r) => r.startsWith(`${org}/`)) : all;
    return okText({ org, repos });
  }

  if (name === "codeotter_review_next") {
    const org = scopedOrg(rawArgs, ctx.org);
    return okText(await reviewNext(org, ctx.viewer, reviewerParam(optString(rawArgs.reviewer, "arguments.reviewer", 200) || "")));
  }

  if (name === "codeotter_get_review") {
    const { shown } = await storedReview(rawArgs, ctx);
    return okText(withoutTranscript(shown));
  }

  if (name === "codeotter_review_pr") {
    const pr = prArg(rawArgs);
    const repoHint = repoArg(rawArgs);
    const force = optBool(rawArgs.force, "arguments.force") ?? false;
    const { repo } = await resolveScopedPr(pr, repoHint, ctx.org, ctx.viewer);
    const shown = await shownTo(ctx.viewer, await score(pr, force, repoHint));
    return okText({ ...withoutTranscript(shown), agentPrompts: reviewPrompts(shown, repo) });
  }

  if (name === "codeotter_get_fix_prompts") {
    const { shown, repo } = await storedReview(rawArgs, ctx);
    return okText({ pr: shown.pr.url, repo: repoOf(shown.pr), prompts: reviewPrompts(shown, repo) });
  }

  if (name === "codeotter_get_learned_rules") {
    const repo = repoArg(rawArgs);
    if (!repo) throw invalidParams("Invalid params: 'arguments.repo' must be a non-empty string");
    checkRepoScope(repo, ctx.org);
    await assertRepo(ctx.viewer, repo);
    const { rows } = await repoRules(repo);
    const texts = (...status: string[]) => rows.filter((r) => status.includes(r.status)).map((r) => r.text);
    return okText({ repo, rules: texts("active", "locked"), suggested: texts("suggested") });
  }

  throw invalidParams(`Unknown tool: ${name}`);
}

const rpcResult = (id: JsonRpcResponse["id"], result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: JsonRpcResponse["id"], code: number, message: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });
const namedParams = (params: unknown): { name: string; args: unknown } => {
  if (!isObj(params) || typeof params.name !== "string" || !params.name) throw invalidParams("Invalid params: 'name' must be a non-empty string");
  return { name: params.name, args: params.arguments };
};

export async function handleMcpMessage(raw: unknown, ctx: McpContext): Promise<JsonRpcResponse | null> {
  if (!isObj(raw)) return rpcError(null, -32600, "Invalid Request: expected a JSON-RPC request object");
  const hasId = Object.hasOwn(raw, "id") && raw.id !== undefined;
  const rawId = hasId ? raw.id : undefined;
  if (hasId && rawId !== null && typeof rawId !== "string" && typeof rawId !== "number") return rpcError(null, -32600, "Invalid Request: 'id' must be a string, number or null");
  const id: string | number | null = rawId === undefined ? null : (rawId as string | number | null);
  const method = raw.method;
  if (typeof method !== "string" || !method) return hasId ? rpcError(id, -32600, "Invalid Request: 'method' must be a non-empty string") : null;
  const params = raw.params;

  if (!hasId) return null;

  try {
    if (method === "initialize") {
      const requestedVersion = isObj(params) ? params.protocolVersion : undefined;
      return rpcResult(id, {
        protocolVersion: negotiateVersion(requestedVersion),
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: "codeotter-mcp", version: VERSION },
        instructions: "CodeOtter reviews git diffs and pull requests with calibrated quality scores, blast radius analysis, outside-caller tracing, and pre-merge safety gates.",
      });
    }

    if (method === "ping") return rpcResult(id, {});

    if (method === "tools/list") return rpcResult(id, { tools: toolsFor(ctx) });

    if (method === "tools/call") {
      const { name, args } = namedParams(params);
      return rpcResult(id, await callTool(name, args, ctx));
    }

    if (method === "prompts/list") return rpcResult(id, { prompts: MCP_PROMPTS });

    if (method === "prompts/get") {
      const { name, args: rawPromptArgs = {} } = namedParams(params);
      if (!isObj(rawPromptArgs)) throw invalidParams("Invalid params: 'arguments' must be an object");
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawPromptArgs)) {
        if (v !== undefined && v !== null) args[k] = String(v);
      }
      return rpcResult(id, promptMessages(name, args));
    }

    return rpcError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    if (isRpcParamError(err)) return rpcError(id, err.rpcCode, err.message);
    return rpcError(id, -32603, err instanceof Error ? err.message : String(err));
  }
}
