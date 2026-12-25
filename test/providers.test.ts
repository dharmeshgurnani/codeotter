import assert from 'node:assert/strict';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'codeotter-providers-test-'));
const prevHome = process.env.CODEOTTER_HOME;
process.env.CODEOTTER_HOME = home;

const { PROVIDERS, HF_AVATARS, HF_LOGO, GEMINI_ICON, listModels, providerIcon, modelIcon } = await import('../core/providers.ts');
const { PROVIDER_DEFS } = await import('../core/provider-defs.ts');
const { resolveModelConfig } = await import('../tui/codeotter.ts');

test('PROVIDERS and the CLI agree on gemini, groq, and deepseek', () => {
  try {
    for (const id of ['gemini', 'groq', 'deepseek'] as const) {
      const def = PROVIDERS[id];
      assert.ok(def, `PROVIDERS should include ${id}`);
      assert.equal(def.api, 'openai');
      const cli = resolveModelConfig({ provider: id });
      assert.equal(def.baseUrl, cli.baseUrl, `${id} baseUrl matches CLI`);
      assert.equal(def.models[0], cli.model, `${id} default model matches CLI`);
      assert.ok(def.keyEnv, `${id} has keyEnv`);
      assert.ok(def.keyUrl?.startsWith('https://'), `${id} has https keyUrl`);
    }

    assert.equal(providerIcon('gemini'), GEMINI_ICON);
    assert.equal(providerIcon('deepseek'), HF_AVATARS.deepseek);
    assert.equal(providerIcon('groq'), HF_LOGO);

    const keys = Object.keys(PROVIDERS);
    const ollamaIdx = keys.indexOf('ollama');
    const customIdx = keys.indexOf('custom');
    for (const id of ['gemini', 'groq', 'deepseek']) {
      assert.ok(keys.indexOf(id) < ollamaIdx, `${id} appears before ollama`);
      assert.ok(keys.indexOf(id) < customIdx, `${id} appears before custom`);
    }
  } finally {
    if (prevHome === undefined) delete process.env.CODEOTTER_HOME;
    else process.env.CODEOTTER_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  }
});

test('gemini does not borrow a Hugging Face avatar', () => {
  const icon = providerIcon('gemini');
  assert.ok(!icon.includes('huggingface'), `providerIcon('gemini') = ${icon}, want Google's own icon (issue #157)`);
  for (const model of ['google/gemini-2.5-pro', 'gemini-2.5-flash', 'gemma-3-27b']) {
    assert.ok(!modelIcon(model).includes('huggingface'), `modelIcon('${model}') = ${modelIcon(model)}`);
  }
});

test('TypeSafe model list: names, ids and strings become string model ids (#164)', async (ctx) => {
  const realFetch = globalThis.fetch;
  ctx.after(() => { globalThis.fetch = realFetch; });
  let reply: unknown = {};
  globalThis.fetch = async () => Response.json(reply);
  const list = (apiKey: string) => listModels('s1-typesafe', { provider: 'jev', baseUrl: 'https://api.typesafe.test', apiKey });

  reply = { models: [{ name: 'jev-latest', description: 'Latest', release_date: '2026-10-22T02:00:00+00:00' }, { name: 'jev-preview' }] };
  assert.deepEqual((await list('key-named-0001')).map((m) => [m.value, m.label]), [['jev-latest', 'jev-latest'], ['jev-preview', 'jev-preview']]);
  ctx.diagnostic('the current shape: objects keyed by name, no id');

  reply = { models: ['jev-1.13.0', { id: 'jev-latest' }] };
  assert.deepEqual((await list('key-older-0002')).map((m) => m.value), ['jev-1.13.0', 'jev-latest']);
  ctx.diagnostic('older shapes still work: plain strings and { id } objects');

  reply = { models: [{ description: 'no id' }, null, 42, { id: 7 }, { name: '' }, { name: 'jev-latest' }] };
  assert.deepEqual((await list('key-mixed-0003')).map((m) => m.value), ['jev-latest']);
  ctx.diagnostic('entries without an id or a name are skipped instead of passed through');

  reply = { models: { name: 'jev-latest' } };
  assert.deepEqual(await list('key-object-0004'), []);
  ctx.diagnostic('a reply without a models array lists nothing');
});

test('one provider list: no second copy of an address, no model id the list does not have', (ctx) => {
  const root = join(import.meta.dirname, '..');
  const files = globSync(['core/**/*.ts', 'tui/**/*.ts', 'web/src/**/*.{ts,tsx}'], { cwd: root }).map((f) => f.replaceAll('\\', '/')).filter((f) => f !== 'core/provider-defs.ts' && !f.includes('.test.'));
  assert.ok(files.length > 100, `only ${files.length} files read`);
  const urls = Object.values(PROVIDER_DEFS).map((d) => d.baseUrl).filter((u) => u.startsWith('https://'));
  const systemOne = new Set(['core/providers.ts']);
  for (const file of files.filter((f) => !systemOne.has(f))) {
    const source = readFileSync(join(root, file), 'utf8');
    for (const url of urls) assert.ok(!source.includes(`"${url}"`), `${file} has its own copy of ${url}. Fix: read PROVIDER_DEFS from core/provider-defs.ts. See AGENTS.md (Two review engines).`);
  }
  const listed = new Set(Object.values(PROVIDER_DEFS).flatMap((d) => [...d.models, d.cliModel]));
  for (const file of ['tui/codeotter.ts', 'web/src/onboarding-page.tsx']) {
    const source = readFileSync(join(root, file), 'utf8');
    for (const [id] of source.matchAll(/(?<![\w/.-])(?:claude|gpt)-[\w.-]*\d[\w.-]*/g)) assert.ok(listed.has(id), `${file} offers ${id}, which no provider in core/provider-defs.ts lists. Fix: use a model id from that list, or add it there. See AGENTS.md (Two review engines).`);
  }
  for (const [id, def] of Object.entries(PROVIDER_DEFS)) if (def.cliModel) assert.ok(def.models.includes(def.cliModel), `${id}: cliModel ${def.cliModel} is not in models`);

  const action = readFileSync(join(root, 'action.yml'), 'utf8');
  const keyEnvs = new Map([...action.matchAll(/^\s*([\w-]+)\) key_env=(\w+) ;;/gm)].map((m) => [m[1], m[2]]));
  for (const [id, def] of Object.entries(PROVIDER_DEFS)) if (def.keyEnv) assert.equal(keyEnvs.get(id), def.keyEnv, `action.yml maps ${id} to ${keyEnvs.get(id) ?? 'nothing'}. Fix: add "${id}) key_env=${def.keyEnv} ;;" to its provider table. See AGENTS.md (Two review engines).`);
  ctx.diagnostic('action.yml maps every provider with a key to its environment variable');
});
