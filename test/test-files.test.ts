import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isTestFile } from "../core/test-files.ts";

Object.assign(process.env, { CODEOTTER_HOME: mkdtempSync(join(tmpdir(), "codeotter-test-files-")), CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" });
const { blastRadius } = await import("../core/diff.ts");
const { computeBlastRadius } = await import("../tui/codeotter.ts");

const shouldBeTests = [
    "test/util.test.ts",
    "tests/test_api.py",
    "src/__tests__/Button.tsx",
    "src/util.spec.ts",
    "spec/models/user_spec.rb",
    "pkg/server_test.go",
    "src/test/java/com/acme/FooTest.java",
    "Acme.Tests/BarTests.cs",
    "test_utils.py",
    "web/src/App.test.tsx",
];

const shouldNotBeTests = [
    "src/latest.ts",
    "src/inspector.js",
    "core/contest.ts",
    "lib/special-offers.ts",
    "docs/specification.md",
    "src/attestation.ts",
    "src/fastest-path.ts",
    "src/respect.ts",
    "src/Latest.ts",
    "testdata/input.json",
];

test("isTestFile is true for real test files", () => {
    for (const p of shouldBeTests) assert.strictEqual(isTestFile(p), true, p);
});

test("isTestFile is false for ordinary files", () => {
    for (const p of shouldNotBeTests) assert.strictEqual(isTestFile(p), false, p);
});

test("blastRadius and computeBlastRadius count test files correctly", () => {
    const plain = [{ path: "src/latest.ts", additions: 3, deletions: 1 }];
    const real = [{ path: "src/latest.test.ts", additions: 3, deletions: 1 }];
    assert.strictEqual(blastRadius(plain).testFiles, 0);
    assert.strictEqual(computeBlastRadius(plain).testFiles, 0);
    assert.strictEqual(blastRadius(real).testFiles, 1);
    assert.strictEqual(computeBlastRadius(real).testFiles, 1);
});