// CodeOtter's own oxlint rules: AGENTS.md rules that a check can enforce.
type Loc = { start: { line: number }; end: { line: number } };
type Comment = { type: "Line" | "Block" | "Shebang"; value: string; loc: Loc };
type Node = { type: string; value?: unknown; loc?: Loc; superClass?: Node | null; quasis?: { value: { cooked: string | null } }[]; regex?: { pattern: string }; name?: string; callee?: Node; object?: Node; property?: Node; arguments?: Node[]; properties?: Node[]; key?: Node; test?: Node | null; left?: Node; right?: Node; operator?: string; id?: Node; init?: Node | null; expression?: Node; source?: Node | null; declaration?: Node | null; kind?: string; parent?: Node | null; body?: Node | Node[] | null };
type Context = { filename: string; sourceCode: { text: string; getAllComments: () => Comment[] }; report: (r: { node?: Node; loc?: Loc; message: string }) => void };

const FORGE_PATH = /\/api\/v\d+\/|\/rest\/(\$\{\}|api\/latest\/|build-status\/|search\/)|_apis\/|api\.bitbucket\.org\/2\.0/;
const FORGE_MESSAGE = "Git server API paths are built only in *.forge.ts files. Fix: add the call to the adapter in core/forges.forge.ts and reach it through forgeOf(repo). See AGENTS.md (One adapter per git server).";
const COMMENT_MESSAGE = "No code comments. Fix: delete it; put the reason in the commit, the PR or docs/. Allowed: one line at the top of the file, a one-line /** JSDoc */, // <name> markers, lint directives. See AGENTS.md (No code comments).";
const LOADING_MESSAGE = "Skeletons, not \"Loading…\". Fix: render the page's skeleton from web/src/components/skeletons.tsx. See AGENTS.md (Skeletons, not \"Loading…\").";
const CLASS_MESSAGE = "No classes in core/. Fix: plain functions and objects; for a typed error use Object.assign(new Error(message), { field }) and narrow with a type guard. See AGENTS.md (Layout).";

const DIFF_MESSAGE = "A hunk line can start with --- or +++ too (a removed SQL comment, an added ++i). Fix: read the diff with parseDiff, hunksOf, diffStats, addedLines or fileHeaderAt from core/diff-parse.ts. See AGENTS.md (One diff parser).";

const REDIRECT_MESSAGE = "fetch follows redirects by default and carries the key to the next host. Fix: pass redirect: \"error\" in an object literal, or in core/ use guardedFetch, which refuses redirects. \"follow\" is only for a download without credentials. See AGENTS.md (Never send credentials to a PR-supplied host or follow API redirects).";

const PAGE_MESSAGE = "A fixed page limit drops the rest of the list without an error. Fix: read until the server has no more pages (pbAll in core/store.net.ts, or stop on a short page); if a limit is needed, throw when it is reached. See AGENTS.md (No silent page limit).";

const UNREF_MESSAGE = "An unref'd time limit lets Node exit, or a test end, before the limit fires, and the promise never settles. Fix: delete the unref and clearTimeout when the work settles. See AGENTS.md (Time limits stay referenced).";

const STRIP_MESSAGE = "This leaves an unterminated <script or <!-- in the text. Fix: also match the end of the text: /<!--[\\s\\S]*?(-->|$)/g for comments, /<[^>]*(>|$)/g for tags. See AGENTS.md (Escape and strip with a complete pattern).";

const ESCAPE_MESSAGE = "A hand-written escape misses characters, usually the backslash. Fix: escapeRegExp(text) from core/regexp.ts. See AGENTS.md (Escape and strip with a complete pattern).";

const SWALLOW_MESSAGE = "The page stays empty and nobody learns why. Fix: show the error (setError, toast.error) in the catch. Allowed only in a setInterval poll, which tries again, and inside a catch block, where an error is already on screen. See AGENTS.md (Failed loads are shown).";

const BARREL_MESSAGE = "No barrel files: a re-export hides where a name lives. Fix: import it from the module that defines it. See AGENTS.md (Layout).";

const STATE_MESSAGE = "A module owns its let state; an exported let can be read stale and looks writable. Fix: keep the let private and export a function that reads or changes it. See AGENTS.md (Layout).";

const calls = (node: Node, name: string) => node.callee?.type === "MemberExpression" && node.callee.property?.name === name;

const forgePaths = {
  meta: { type: "problem" },
  create(context: Context) {
    if (context.filename.endsWith(".forge.ts")) return {};
    const check = (node: Node, text: string) => { if (FORGE_PATH.test(text)) context.report({ node, message: FORGE_MESSAGE }); };
    return {
      Literal(node: Node) { if (typeof node.value === "string") check(node, node.value); },
      TemplateLiteral(node: Node) { check(node, (node.quasis || []).map((q) => q.value.cooked || "").join("${}")); },
    };
  },
};

const allowedComment = (c: Comment, first: number) =>
  c.type === "Shebang" ||
  (c.loc.start.line === first && c.type === "Line") ||
  (c.type === "Block" && c.value.startsWith("*") && c.loc.start.line === c.loc.end.line) ||
  (c.type === "Line" && /^ <\/?[a-z0-9-]+>$/.test(c.value)) ||
  /^\s*(oxlint|eslint)-(disable|enable)/.test(c.value) ||
  (c.type === "Line" && c.value.startsWith("/ <reference"));

const noComments = {
  meta: { type: "suggestion" },
  create(context: Context) {
    return {
      Program() {
        const top = context.sourceCode.text.startsWith("#!") ? 2 : 1;
        for (const c of context.sourceCode.getAllComments()) if (!allowedComment(c, top)) context.report({ loc: c.loc, message: COMMENT_MESSAGE });
      },
    };
  },
};

const noClasses = {
  meta: { type: "suggestion" },
  create(context: Context) {
    const report = (node: Node) => context.report({ node, message: CLASS_MESSAGE });
    return { ClassDeclaration: report, ClassExpression: report };
  },
};

const noReexport = {
  meta: { type: "suggestion" },
  create(context: Context) {
    return {
      ExportAllDeclaration(node: Node) { context.report({ node, message: BARREL_MESSAGE }); },
      ExportNamedDeclaration(node: Node) { if (node.source) context.report({ node, message: BARREL_MESSAGE }); },
    };
  },
};

const noExportedLet = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      ExportNamedDeclaration(node: Node) { if (node.declaration?.type === "VariableDeclaration" && node.declaration.kind === "let") context.report({ node, message: STATE_MESSAGE }); },
    };
  },
};

const LOADING = /\bLoading\s*(…|\.\.\.)/;
const noLoadingText = {
  meta: { type: "suggestion" },
  create(context: Context) {
    const check = (node: Node, text: unknown) => { if (typeof text === "string" && LOADING.test(text)) context.report({ node, message: LOADING_MESSAGE }); };
    return {
      JSXText(node: Node) { check(node, node.value); },
      Literal(node: Node) { check(node, node.value); },
      TemplateLiteral(node: Node) { check(node, (node.quasis || []).map((q) => q.value.cooked || "").join("")); },
    };
  },
};

const FILE_HEADER = /^(\+\+\+|---)( |$)/;
const FILE_HEADER_RE = /\^(\\\+\\\+\\\+|---(?! FAIL))/;
const diffHeaders = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      CallExpression(node: Node) {
        const arg = node.arguments?.[0];
        if (calls(node, "startsWith") && typeof arg?.value === "string" && FILE_HEADER.test(arg.value)) context.report({ node, message: DIFF_MESSAGE });
      },
      Literal(node: Node) { if (node.regex && FILE_HEADER_RE.test(node.regex.pattern)) context.report({ node, message: DIFF_MESSAGE }); },
    };
  },
};

const isFetch = (callee?: Node) => (callee?.type === "Identifier" && callee.name === "fetch") || (callee?.type === "MemberExpression" && callee.object?.name === "globalThis" && callee.property?.name === "fetch");
const fetchRedirect = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      CallExpression(node: Node) {
        if (isFetch(node.callee) && !node.arguments?.[1]?.properties?.some((p) => p.key?.name === "redirect")) context.report({ node, message: REDIRECT_MESSAGE });
      },
    };
  },
};

const capsPages = (test?: Node | null): boolean =>
  test?.type === "LogicalExpression" ? capsPages(test.left) || capsPages(test.right)
    : test?.type === "BinaryExpression" && /^<=?$/.test(test.operator || "") && /page/i.test(test.left?.name || "") && typeof test.right?.value === "number";
const pageCap = {
  meta: { type: "problem" },
  create(context: Context) {
    const check = (node: Node) => { if (capsPages(node.test)) context.report({ node, message: PAGE_MESSAGE }); };
    return { ForStatement: check, WhileStatement: check, DoWhileStatement: check };
  },
};

const inPromiseExecutor = (node: Node): boolean => {
  for (let n: Node | null | undefined = node; n; n = n.parent) {
    if (/Function/.test(n.type) && n.parent?.type === "NewExpression" && n.parent.callee?.name === "Promise") return true;
  }
  return false;
};
const isSetTimeout = (node?: Node | null) => node?.type === "CallExpression" && node.callee?.name === "setTimeout";
const noUnrefDeadline = {
  meta: { type: "problem" },
  create(context: Context) {
    const timers = new Set<string>();
    return {
      VariableDeclarator(node: Node) { if (node.id?.name && isSetTimeout(node.init) && inPromiseExecutor(node)) timers.add(node.id.name); },
      CallExpression(node: Node) {
        if (!calls(node, "unref") || !inPromiseExecutor(node)) return;
        const target = node.callee?.object;
        if (isSetTimeout(target) || (target?.name && timers.has(target.name))) context.report({ node, message: UNREF_MESSAGE });
      },
    };
  },
};

const regexpEscape = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      CallExpression(node: Node) {
        const to = node.arguments?.[1]?.value;
        if ((calls(node, "replace") || calls(node, "replaceAll")) && typeof to === "string" && to.startsWith("\\")) context.report({ node, message: ESCAPE_MESSAGE });
      },
    };
  },
};

const OPEN_STRIP = /^<(!--\[\\s\\S\]\*\?--|\[\^>\][*+])>$/;
const htmlStrip = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      CallExpression(node: Node) {
        const pattern = node.arguments?.[0]?.regex?.pattern;
        if ((calls(node, "replace") || calls(node, "replaceAll")) && pattern && OPEN_STRIP.test(pattern)) context.report({ node, message: STRIP_MESSAGE });
      },
    };
  },
};

const isEmptyFunction = (fn?: Node) => !!fn?.body && !Array.isArray(fn.body) && fn.body.type === "BlockStatement" && Array.isArray(fn.body.body) && !fn.body.body.length;
const errorIsHandledElsewhere = (node: Node): boolean => {
  for (let n: Node | null | undefined = node; n; n = n.parent) {
    if (n.type === "CatchClause" || (n.type === "CallExpression" && n.callee?.name === "setInterval")) return true;
  }
  return false;
};
const noSwallowedLoad = {
  meta: { type: "problem" },
  create(context: Context) {
    return {
      CallExpression(node: Node) {
        if (calls(node, "catch") && isEmptyFunction(node.arguments?.[0]) && !errorIsHandledElsewhere(node)) context.report({ node, message: SWALLOW_MESSAGE });
      },
    };
  },
};

export default { meta: { name: "codeotter" }, rules: { "forge-paths": forgePaths, "no-comments": noComments, "no-classes": noClasses, "no-reexport": noReexport, "no-exported-let": noExportedLet, "no-loading-text": noLoadingText, "diff-headers": diffHeaders, "fetch-redirect": fetchRedirect, "page-cap": pageCap, "no-unref-deadline": noUnrefDeadline, "regexp-escape": regexpEscape, "html-strip": htmlStrip, "no-swallowed-load": noSwallowedLoad } };
