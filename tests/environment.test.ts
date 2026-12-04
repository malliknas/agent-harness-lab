import test from "node:test";
import assert from "node:assert/strict";
import { ExperimentEnvironment, experiments } from "../src/environment.js";

test("record validation rejects duplicate IDs, invalid scores, and no completed record", () => {
  const row = { id: "one", status: "completed", accuracy: 0.8, notes: "example" };
  for (const records of [[], [row, row], [{ ...row, accuracy: Infinity }], [{ ...row, accuracy: 1.1 }], [{ ...row, status: "failed" }]]) {
    assert.throws(() => experiments(records));
  }
});
test("tools enforce argument shape and cannot outlive the environment", async () => {
  const env = new ExperimentEnvironment([{ id: "one", status: "completed", accuracy: 0.8, notes: "example" }]);
  const signal = new AbortController().signal;
  assert.throws(() => env.tools(), /Open/);
  await env.open(signal);
  const [list, read] = env.tools();
  await assert.rejects(list!.execute({ extra: true }, signal), /empty object/);
  await assert.rejects(read!.execute({ id: "one", extra: true }, signal), /only an id/);
  await assert.rejects(read!.execute({ id: "missing" }, signal), /does not exist/);
  const returned = await read!.execute({ id: "one" }, signal) as {accuracy:number};
  returned.accuracy = 0;
  assert.equal((await read!.execute({ id: "one" }, signal) as {accuracy:number}).accuracy, 0.8);
  await env.close();
  await assert.rejects(read!.execute({ id: "one" }, signal), /closed/);
});
test("ties use a deterministic experiment ID order", async () => {
  const env = new ExperimentEnvironment([
    { id: "b", status: "completed", accuracy: 0.8, notes: "example" },
    { id: "a", status: "completed", accuracy: 0.8, notes: "example" },
  ]);
  const signal = new AbortController().signal;
  await env.open(signal);
  const evidence = [{ callId: "one", name: "read_run", args: { id: "a" }, ok: true,
    value: { id: "a", status: "completed", accuracy: 0.8, notes: "example" } }];
  assert.equal((await env.verify('{"runId":"a","accuracy":0.8,"citations":["a"]}', evidence, signal)).passed, true);
  assert.equal((await env.verify('{"runId":"b","accuracy":0.8,"citations":["b"]}', evidence, signal)).passed, false);
  await env.close();
});
