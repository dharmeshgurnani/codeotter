// CodeOtter's own oxlint rules: AGENTS.md rules that a check can enforce.
type Loc = { start: { line: number }; end: { line: number } };
type Comment = { type: "Line" | "Block" | "Shebang"; value: string; loc: Loc };
type Node = { type: string; value?: unknown; loc?: Loc; superClass?: Node | null; quasis?: { value: { cooked: string | null } }[] };
type Context = { filename: string; sourceCode: { text: string; getAllComments: () => Comment[] }; report: (r: { node?: Node; loc?: Loc; message: string }) => void };

const FORGE_PATH = /\/api\/v\d+\/|\/rest\/(\$\{\}|api\/latest\/|build-status\/|search\/)|_apis\/|api\.bitbucket\.org\/2\.0/;
const FORGE_MESSAGE = "Git server API paths are built only in *.forge.ts files. Fix: add the call to the adapter in core/forges.forge.ts and reach it through forgeOf(repo). See AGENTS.md (GitHub, GitLab, Bitbucket...).";
const COMMENT_MESSAGE = "No code comments. Fix: delete it; put the reason in the commit, the PR or docs/. Allowed: one line at the top of the file, a one-line /** JSDoc */, // <name> markers, lint directives. See AGENTS.md (No code comments).";
const LOADING_MESSAGE = "Skeletons, not \"Loading…\". Fix: render the page's skeleton from web/src/components/skeletons.tsx. See AGENTS.md (Skeletons, not \"Loading…\").";
const CLASS_MESSAGE = "No classes in core/. Fix: plain functions and objects; for a typed error use Object.assign(new Error(message), { field }) and narrow with a type guard. See AGENTS.md (Layout).";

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

export default { meta: { name: "codeotter" }, rules: { "forge-paths": forgePaths, "no-comments": noComments, "no-classes": noClasses, "no-loading-text": noLoadingText } };
