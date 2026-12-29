// Failed local runtime installs surface on localStatus, Local models and Model provider.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "codeotter-local-runtime-error-"));
const savedEnv = {
  CODEOTTER_HOME: process.env.CODEOTTER_HOME,
  PR_SCORER_DATA: process.env.PR_SCORER_DATA,
  CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK,
  PB_URL: process.env.PB_URL,
};
process.env.CODEOTTER_HOME = home;
process.env.PR_SCORER_DATA = join(home, "data");
process.env.CODEOTTER_UPDATE_CHECK = "0";
process.env.PB_URL = "";

const { app } = await import("../core/app.http.ts");
const { LOCAL, modelPath, runtimeAssets, runtimeBin, runtimeDir } = await import("../core/providers.ts");
const { clearDownload, downloadState, ensureRuntime, localStatus } = await import("../core/local-models.net.ts");
const { store } = await import("../core/store.net.ts");

interface Cell { text?: string; tone?: string }
interface Action { id: string; disabled?: boolean; loading?: boolean }
interface Row { id: string; state?: string; cells: Record<string, string | Cell>; actions?: Action[]; settings?: { values?: Record<string, unknown> } }
interface PageResp { values: Record<string, { rows: Row[] }> }

const touch = (p: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, ""); };

test("failed runtime install is shown on localStatus, Local models, and Model provider (#432)", async (ctx) => {
  const realFetch = globalThis.fetch;
  const model = LOCAL["qwen-coder-1.5b"];
  assert.ok(model && model.kind === "llm" && model.runtime === "llama");

  ctx.after(() => {
    globalThis.fetch = realFetch;
    clearDownload(model.id);
    clearDownload(`runtime:${model.runtime}`);
    for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  touch(modelPath(model));
  globalThis.fetch = (async () => new Response("upstream down", { status: 503 })) as typeof fetch;

  const dlRes = await app.request("/api/settings/models/download", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item: model.id }),
  });
  assert.equal(dlRes.status, 200);

  for (let i = 0; i < 40 && !downloadState(`runtime:${model.runtime}`)?.error; i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.match(downloadState(`runtime:${model.runtime}`)?.error || "", /HTTP 503/);

  const st = localStatus(model);
  assert.equal(st.state, "error");
  assert.match(st.text, /Runtime install failed:.*HTTP 503/);
  ctx.diagnostic("localStatus reports runtime install error instead of Ready");

  const pageRes = await app.request("/api/settings/models");
  assert.equal(pageRes.status, 200);
  const page = (await pageRes.json()) as PageResp;
  const llmRow = page.values.llm.rows.find((r) => r.id === model.id);
  assert.ok(llmRow);
  assert.equal(llmRow.state, "error");
  const statusCell = llmRow.cells.status as Cell;
  assert.equal(statusCell.tone, "bad");
  assert.match(statusCell.text || "", /Runtime install failed:.*HTTP 503/);
  const dlAction = llmRow.actions?.find((a) => a.id === "download");
  const delAction = llmRow.actions?.find((a) => a.id === "delete");
  assert.ok(dlAction && !dlAction.disabled && !dlAction.loading, "failed model row allows retrying Download");
  assert.ok(delAction && !delAction.disabled, "downloaded model files can still be deleted when runtime install failed");

  const rtRow = page.values.runtime.rows.find((r) => r.id === model.runtime);
  assert.ok(rtRow);
  const rtStatus = rtRow.cells.status as Cell;
  assert.equal(rtStatus.tone, "bad");
  assert.match(rtStatus.text || "", /HTTP 503/);
  ctx.diagnostic("Local models page shows the failure on both the model row and the Runtimes table");

  const useRes = await app.request("/api/settings/models/use", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item: model.id }),
  });
  assert.equal(useRes.status, 500);
  const useErr = (await useRes.json()) as { error?: string };
  assert.match(useErr.error || "", /Runtime install failed:.*HTTP 503/);

  await store.setSetting("llm", { provider: `local_${model.id}` });
  const activeModelsRes = await app.request("/api/settings/models");
  const activeModels = (await activeModelsRes.json()) as PageResp;
  const activeRow = activeModels.values.llm.rows.find((r) => r.id === model.id);
  assert.ok(activeRow);
  assert.equal((activeRow.cells.status as Cell).tone, "bad");
  assert.match((activeRow.cells.status as Cell).text || "", /Runtime install failed:.*HTTP 503/);

  const providerRes = await app.request("/api/settings/model");
  assert.equal(providerRes.status, 200);
  const providerPage = (await providerRes.json()) as PageResp;
  const llmEngine = providerPage.values.engines.rows.find((r) => r.id === "llm");
  assert.match(String(llmEngine?.settings?.values?.llmStatus || ""), /Runtime install failed:.*HTTP 503/);
  ctx.diagnostic("active local model shows the runtime error on both Local models and Model provider");

  const assets = runtimeAssets(model.runtime);
  if (assets.length) {
    clearDownload(`runtime:${model.runtime}`);
    globalThis.fetch = (async () => new Response("corrupt-archive", { status: 200, headers: { "content-length": "15" } })) as typeof fetch;
    await assert.rejects(() => ensureRuntime(model.runtime), /Checksum mismatch/);
    assert.match(downloadState(`runtime:${model.runtime}`)?.error || "", /Checksum mismatch/);
    assert.equal(downloadState(`runtime:${model.runtime}`)?.label, "Verifying");
    assert.equal(localStatus(model).state, "error");
    assert.match(localStatus(model).text, /Runtime install failed:.*Checksum mismatch/);
    ctx.diagnostic("download-time checksum failure preserves the Verifying label and records the error");

    clearDownload(`runtime:${model.runtime}`);
    for (const asset of assets) touch(join(runtimeDir(model.runtime), asset));
    await assert.rejects(() => ensureRuntime(model.runtime), /Checksum mismatch/);
    assert.match(downloadState(`runtime:${model.runtime}`)?.error || "", /Checksum mismatch/);
    assert.equal(localStatus(model).state, "error");
    assert.match(localStatus(model).text, /Runtime install failed:.*Checksum mismatch/);
    ctx.diagnostic("post-download checksum failure is also recorded on runtime download state");
  }

  touch(runtimeBin(model.runtime));
  const bin = await ensureRuntime(model.runtime);
  assert.equal(bin, runtimeBin(model.runtime));
  assert.equal(downloadState(`runtime:${model.runtime}`), undefined);
  assert.equal(localStatus(model).state, "ready");
  const okPage = (await (await app.request("/api/settings/models")).json()) as PageResp;
  const okRt = okPage.values.runtime.rows.find((r) => r.id === model.runtime);
  assert.equal((okRt?.cells.status as Cell).text, "Installed");
  ctx.diagnostic("a subsequent successful runtime install clears the stale error");
});
