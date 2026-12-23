// Points CODEOTTER_HOME at a fresh temp dir before a test imports core/.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function tempHome(prefix = "codeotter-test-"): string {
  const home = mkdtempSync(join(tmpdir(), prefix));
  Object.assign(process.env, { CODEOTTER_HOME: home, PB_URL: "", CODEOTTER_UPDATE_CHECK: "0" });
  return home;
}
