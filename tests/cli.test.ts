import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const run = (...args: string[]) => spawnSync(process.execPath, ["dist/src/cli.js", ...args], {
  encoding: "utf8", env: { ...process.env, OPENROUTER_API_KEY: "", MODEL: "" }, timeout: 10000,
});

test("CLI runs the offline agent and protects its saved results", async () => {
  await mkdir("runs", { recursive: true });
  const root = await mkdtemp(resolve("runs", "cli-test-"));
  const output = resolve(root, "agent");
  const first = run("agent", "--output", output);
  assert.equal(first.status, 0, first.stderr);
  const bytes = await readFile(resolve(output, "result.json"), "utf8");
  assert.equal(JSON.parse(bytes).status, "passed");
  const second = run("agent", "--output", output);
  assert.equal(second.status, 2);
  assert.equal(await readFile(resolve(output, "result.json"), "utf8"), bytes);
});

test("evaluation exit status reflects failures unless explicitly overridden", async () => {
  const first = run("eval");
  assert.equal(first.status, 1, first.stderr);
  const second = run("eval", "--allow-failures");
  assert.equal(second.status, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).failed, 2);
});

test("missing live credentials fail before any output is created", async () => {
  const output = resolve("runs", "no-credentials-" + Date.now());
  const result = run("agent", "--provider", "openrouter", "--model", "test/model", "--output", output);
  assert.equal(result.status, 2); assert.match(result.stderr, /requires/);
  await assert.rejects(stat(output), { code: "ENOENT" });
});

test("CLI rejects unknown options and invalid limits", () => {
  assert.equal(run("agent", "--max-steps", "0").status, 2);
  assert.equal(run("agent", "--provider", "unknown").status, 2);
  assert.equal(run("agent", "--unknown").status, 2);
});
