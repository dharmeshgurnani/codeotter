// CodeOtter's own oxlint rules: the file name says what a core module may do.
type Node = { type: string; value?: unknown; quasis?: { value: { cooked: string | null } }[] };
type Context = { filename: string; report: (r: { node: Node; message: string }) => void };

const FORGE_PATH = /\/api\/v\d+\/|\/rest\/(\$\{\}|api\/latest\/|build-status\/|search\/)|_apis\/|api\.bitbucket\.org\/2\.0/;
const FORGE_MESSAGE = "Git server API paths are built only in *.forge.ts files. Fix: add the call to the adapter in core/forges.forge.ts and reach it through forgeOf(repo). See AGENTS.md (GitHub, GitLab, Bitbucket...).";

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

export default { meta: { name: "codeotter" }, rules: { "forge-paths": forgePaths } };
