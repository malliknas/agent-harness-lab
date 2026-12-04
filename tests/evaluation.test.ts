import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluate, parseCases, score } from "../src/evaluation.js";
import { FixtureTextModel } from "../src/models.js";
import type { Model } from "../src/types.js";

test("exact comparison normalizes unicode, case, and whitespace", () => {
  assert.equal(score("  ＣＯＮＴＥＸＴ\n  tools ", "context tools", "exact"), 1);
  assert.equal(score("context tools extra", "context tools", "exact"), 0);
});
for (const output of ["", " ", "NaN", "Infinity", "0x0", "0 extra", "0 and 1"]) {
  test(`numeric comparison rejects ${JSON.stringify(output)}`, () => assert.equal(score(output, "0", "number"), 0));
}
test("numeric comparison accepts decimal and scientific notation", () => {
  assert.equal(score("1e3", "1000", "number"), 1);
  assert.equal(score(".25", "0.25", "number"), 1);
});
test("token set F1 reports partial coverage", () => {
  assert.equal(score("tools context context", "tools context verification", "token_f1"), 0.8);
  assert.equal(score("", "tools", "token_f1"), 0);
});
test("sample evaluation contains deliberate failures", async () => {
  const cases = parseCases(await readFile("fixtures/cases.jsonl", "utf8"));
  const responses = JSON.parse(await readFile("fixtures/responses.json", "utf8")) as Record<string,string>;
  const result = await evaluate(cases, new FixtureTextModel(responses));
  assert.deepEqual(result.summary, { total: 4, passed: 2, failed: 2, errors: 0, passRate: 0.5, meanScore: 0.7 });
});
test("expected answers are never passed to the model", async () => {
  const cases = parseCases('{"id":"one","prompt":"question","expected":"hidden_reference","scorer":"exact"}');
  const model: Model = { name: "test", complete: async (messages, tools) => {
    assert.equal(JSON.stringify(messages).includes("hidden_reference"), false);
    assert.deepEqual(tools, []);
    return { kind: "answer", text: "wrong" };
  } };
  assert.equal((await evaluate(cases, model)).summary.failed, 1);
});
test("model errors remain in the evaluation denominator", async () => {
  const cases = parseCases('{"id":"one","prompt":"question","expected":"answer","scorer":"exact"}');
  const model: Model = { name: "test", complete: async () => { throw new Error("failed"); } };
  const result = await evaluate(cases, model);
  assert.equal(result.summary.errors, 1); assert.equal(result.summary.meanScore, 0); assert.equal(result.summary.passRate, 0);
});
for (const line of ["broken", "{}", '{"id":"one","prompt":"q","expected":"NaN","scorer":"number"}',
  '{"id":"one","prompt":"q","expected":"answer","scorer":"other"}']) {
  test("invalid evaluation data is rejected: " + line.slice(0, 30), () => assert.throws(() => parseCases(line)));
}
