// The one-time line that links the GitHub repository after a terminal review.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STAR_LINE = "CodeOtter is free and open source. Star it to follow releases: https://github.com/dharmeshgurnani/CodeOtter";
export const STAR_LINE_MARKER = "star-line-shown";
const CI_VARS = ["CI", "CONTINUOUS_INTEGRATION", "BUILD_ID", "BUILD_NUMBER", "RUN_ID", "TF_BUILD", "JENKINS_URL", "TEAMCITY_VERSION", "CODEBUILD_BUILD_ID"];

export function inCi(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_VARS.some((name) => {
    const value = env[name]?.trim().toLowerCase();
    return !!value && value !== "0" && value !== "false";
  });
}

/** Prints STAR_LINE at most once per CODEOTTER_HOME, only to a terminal outside CI while the attribution is shown; returns whether it printed. */
export async function starLineOnce(print: (line: string) => void): Promise<boolean> {
  if (!process.stdout.isTTY || inCi()) return false;
  try {
    const { attributionHidden, CODEOTTER_HOME } = await import("../core/config.ts");
    if (attributionHidden()) return false;
    mkdirSync(CODEOTTER_HOME, { recursive: true });
    writeFileSync(join(CODEOTTER_HOME, STAR_LINE_MARKER), "", { flag: "wx" });
  } catch {
    return false;
  }
  print(STAR_LINE);
  return true;
}
