import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'codeotter-providers-test-'));
const prevHome = process.env.CODEOTTER_HOME;
process.env.CODEOTTER_HOME = home;

const { PROVIDERS, HF_AVATARS, HF_LOGO, providerIcon } = await import('../core/providers.ts');
const { resolveModelConfig } = await import('../tui/codeotter.ts');

test('PROVIDERS matches CLI resolveModelConfig for gemini, groq, and deepseek', () => {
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

    assert.equal(providerIcon('gemini'), HF_AVATARS.google);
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
