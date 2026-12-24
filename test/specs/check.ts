// Checks the TLA+ models in this folder with TLC, on local Java or in Docker.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const JAR_URL = "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar";
const JAR_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const JAVA_IMAGE = "eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70";
const JAVA_ARGS = ["-Xmx512m", "-XX:+UseParallelGC", "-cp"];
const TLC_OK = 0;
const TLC_INVARIANT_VIOLATED = 12;
const TLC_PROPERTY_VIOLATED = 13;

const specs = import.meta.dirname;
const cache = join(homedir(), ".cache", "codeotter");
const jar = join(cache, "tla2tools-1.7.4.jar");
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function ensureJar(): Promise<void> {
  try {
    if (sha256(readFileSync(jar)) === JAR_SHA256) return;
  } catch {}
  const r = await fetch(JAR_URL);
  if (!r.ok) throw new Error(`tla2tools.jar: HTTP ${r.status}`);
  const body = Buffer.from(await r.arrayBuffer());
  if (sha256(body) !== JAR_SHA256) throw new Error("tla2tools.jar: checksum mismatch");
  mkdirSync(cache, { recursive: true });
  writeFileSync(jar, body);
}

const hasJava = spawnSync("java", ["-version"]).status === 0;

function tlc(module: string, config: string): { status: number | null; output: string } {
  const meta = mkdtempSync(join(tmpdir(), "codeotter-tlc-"));
  const args = (dir: string, states: string) => ["tlc2.TLC", "-workers", "2", "-metadir", states, "-config", `${dir}/${config}`, `${dir}/${module}.tla`];
  try {
    const r = hasJava
      ? spawnSync("java", [...JAVA_ARGS, jar, ...args(specs, meta)], { encoding: "utf8" })
      : spawnSync("docker", ["run", "--rm", "--network", "none", "-v", `${specs}:/specs:ro`, "-v", `${jar}:/tla2tools.jar:ro`, JAVA_IMAGE, "java", ...JAVA_ARGS, "/tla2tools.jar", ...args("/specs", "/tmp/states")], { encoding: "utf8" });
    if (r.error) throw r.error;
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(meta, { recursive: true, force: true });
  }
}

const checked = new Set<string>();
function expectStatus(module: string, variant: string, status: number, text: string, label: string): void {
  const config = `${module}${variant}.cfg`;
  checked.add(config);
  const r = tlc(module, config);
  if (r.status !== status || !r.output.includes(text)) {
    console.error(r.output);
    throw new Error(`${config}: expected TLC exit ${status} with "${text}", got ${r.status}`);
  }
  console.log(`✓ ${label} (${/(\d[\d,]*) distinct states found/.exec(r.output.split("\n").filter((l) => /distinct states found/.test(l)).at(-1) || "")?.[1] || "?"} states)`);
  if (process.argv.includes("--trace")) console.log(r.output);
}
const holds = (module: string, variant: string, label: string) => expectStatus(module, variant, TLC_OK, "No error has been found", label);
const breaks = (module: string, variant: string, invariant: string, label: string) => expectStatus(module, variant, TLC_INVARIANT_VIOLATED, `Invariant ${invariant} is violated`, label);
const neverSettles = (module: string, variant: string, label: string) => expectStatus(module, variant, TLC_PROPERTY_VIOLATED, "Temporal properties were violated", label);

await ensureJar();

holds("ReviewQueue", "", "every commit the queue records was reviewed, the newest commit of an open pull request is reviewed or out of tries, and the poll prunes only closed pull requests, once per recorded review");
breaks("ReviewQueue", "Before248", "HeadNotSkipped", "the queue as it was before #248 is caught");
breaks("ReviewQueue", "Before277", "FinalPerRecord", "the queue as it was before #277, which wrote back the records a failed review had read, is caught");

holds("WebhookDelivery", "", "only signed deliveries enqueue, a remembered id enqueues once and was routed, and only the queue reviews, after the answer");
holds("WebhookDelivery", "Restart", "a delivery id in the store does not enqueue again after a restart");
breaks("WebhookDelivery", "NoSignatureCheck", "UnsignedNeverEnqueued", "a skipped signature check is caught");
breaks("WebhookDelivery", "LateRemember", "RepeatNotEnqueued", "an await between looking up and remembering a delivery id is caught");
breaks("WebhookDelivery", "LateAnswer", "AnsweredBeforeReview", "an answer that waits for the routing is caught");
breaks("WebhookDelivery", "InlineReview", "OnlyQueueReviews", "a review outside the queue is caught");
breaks("WebhookDelivery", "Before410", "RememberedWasRouted", "the webhook handling before #410, which kept the id of a failed routing, is caught");
breaks("WebhookDelivery", "Before411", "RepeatNeverEnqueued", "the webhook handling before #411, which kept ids in memory only, is caught");

holds("OutboundBreaker", "", "an open breaker admits nothing, one probe runs at a time and frees its slot, starts are spaced, and waiting calls obey a breaker or pause that came meanwhile");
holds("OutboundBreaker", "Reopens", "the same when old calls end during the cool-down and the probe, and the breaker opens again");
breaks("OutboundBreaker", "LateOpen", "OpensAtLimit", "a breaker that opens one failure late is caught");
breaks("OutboundBreaker", "NoFailFast", "OpenAdmitsNothing", "a call let through before the cool-down ends is caught");
breaks("OutboundBreaker", "ManyProbes", "OneProbe", "a second probe is caught");
breaks("OutboundBreaker", "StuckProbe", "ProbeSlotIsFreed", "a refused probe that keeps its slot is caught");
breaks("OutboundBreaker", "ShorterPause", "PauseHolds", "a shorter pause that replaces a longer one is caught");
breaks("OutboundBreaker", "NoSpacing", "SpacedStarts", "a pause that ignores reserved starts is caught");
breaks("OutboundBreaker", "Before408", "NothingSentWhileOpen", "a breaker not checked again after a wait, as before #408, is caught");
breaks("OutboundBreaker", "Before409", "NothingSentWhilePaused", "a pause not checked again after a wait, as before #409, is caught");
breaks("OutboundBreaker", "OldResults", "CoolDownHolds", "a call sent before the breaker opened that closes it during the cool-down is caught");

holds("SandboxCleanup", "", "the container and temp tree of every run are removed, the tree last; none runs after an exit and the next start, also after a crash, removes what is left");
holds("SandboxCleanup", "QuickCreate", "an exit leaves no container, without the next start, when Docker creates one within the pause");
neverSettles("SandboxCleanup", "NoRemoval", "a killed client without docker rm is caught");
neverSettles("SandboxCleanup", "OneRemoval", "a single docker rm that races the container's creation is caught");
breaks("SandboxCleanup", "TreeFirst", "TreeOutlivesContainer", "a tree removed before its container is caught");
neverSettles("SandboxCleanup", "NoExitCleanup", "an exit without stopSandboxes() is caught");
breaks("SandboxCleanup", "DropsName", "NoneRunsAfterExit", "a removal that forgets the container before it is gone (#405) is caught");
breaks("SandboxCleanup", "OneExitRemoval", "NoneLeftAfterExit", "a single docker rm at exit that races the container's creation (#406) is caught");
breaks("SandboxCleanup", "NoSweep", "NoneLeftAfterRestart", "a start that leaves the containers of an earlier run (#406) is caught");
breaks("SandboxCleanup", "NoTreeSweep", "NoneLeftAfterRestart", "a start after a crash that leaves the trees of an earlier run (#279) is caught");
breaks("SandboxCleanup", "ClientSurvives", "NoneRunsAfterExit", "a docker client that outlives CodeOtter and starts the container (#407) is caught");

const unchecked = readdirSync(specs).filter((f) => f.endsWith(".cfg") && !checked.has(f));
if (unchecked.length) throw new Error(`Not checked: ${unchecked.join(", ")}`);
