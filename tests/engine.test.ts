import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runHarness } from "../src/engine.js";
import { ExperimentEnvironment, TASK } from "../src/environment.js";
import { FixtureAgent, ReplayModel } from "../src/models.js";
import type { Model, ModelTurn, Tool } from "../src/types.js";

const records = JSON.parse(await readFile("fixtures/experiments.json", "utf8")) as unknown;
const answer = JSON.stringify({ runId: "run-b", accuracy: 0.88, citations: ["run-b"] });
const read = (id = "read-1"): ModelTurn => ({ kind: "tools", calls: [{ id, name: "read_run", arguments: '{"id":"run-b"}' }] });
class Tracked extends ExperimentEnvironment {
  closed = false;
  override async close() { this.closed = true; await super.close(); }
}
function mock(complete: Model["complete"]): Model { return { name: "unit-fixture", complete }; }

test("fixture agent gathers evidence, verifies, and closes its environment", async () => {
  const env = new Tracked(records);
  const result = await runHarness(new FixtureAgent(), env, TASK);
  assert.equal(result.status, "passed"); assert.equal(result.modelCalls, 3); assert.equal(result.toolCalls, 5);
  assert.equal(result.answer, answer); assert.equal(result.cleanup, "closed"); assert.equal(env.closed, true);
  assert.equal(result.trace.at(-1)?.type, "environment_closed");
});

test("a lucky correct guess without an observed citation fails", async () => {
  const result = await runHarness(new ReplayModel([{ kind: "answer", text: answer }]), new Tracked(records), TASK, { maxRepairs: 0 });
  assert.equal(result.status, "failed"); assert.match(result.verification!.reason, /successfully read/);
});

test("verification rejects a wrong numerical value despite a valid selection", async () => {
  const result = await runHarness(new ReplayModel([read(), { kind: "answer", text: answer.replace("0.88", "0.12") }]),
    new Tracked(records), TASK, { maxRepairs: 0 });
  assert.equal(result.status, "failed"); assert.match(result.verification!.reason, /Accuracy does not match/);
});

test("verification feedback supports a bounded repair", async () => {
  const model = new ReplayModel([{ kind: "answer", text: '{"runId":"run-c","accuracy":0.99,"citations":[]}' },
    read(), { kind: "answer", text: answer }]);
  const result = await runHarness(model, new Tracked(records), TASK);
  assert.equal(result.status, "passed"); assert.equal(result.repairs, 1); assert.equal(result.modelCalls, 3);
});

test("unknown tools and malformed arguments become tool observations", async () => {
  const result = await runHarness(new ReplayModel([
    { kind: "tools", calls: [{ id: "unknown", name: "not_available", arguments: "{}" }] },
    { kind: "tools", calls: [{ id: "malformed", name: "read_run", arguments: "{broken" }] },
    read(), { kind: "answer", text: answer },
  ]), new Tracked(records), TASK);
  assert.equal(result.status, "passed");
  const errors = result.trace.filter(event => event.type === "tool_result" && (event.data as {ok:boolean}).ok === false);
  assert.equal(errors.length, 2);
});

test("step limit stops an unfinished run and still closes", async () => {
  const env = new Tracked(records);
  const result = await runHarness(new FixtureAgent(), env, TASK, { maxSteps: 1 });
  assert.equal(result.reason, "step_limit"); assert.equal(result.status, "stopped"); assert.equal(env.closed, true);
});

test("tool limits reject an entire oversized batch before executing it", async () => {
  const result = await runHarness(new FixtureAgent(), new Tracked(records), TASK, { maxToolCalls: 1 });
  assert.equal(result.reason, "tool_limit"); assert.equal(result.toolCalls, 1); assert.equal(result.modelCalls, 2);
});

test("per-step tool limit is enforced", async () => {
  const result = await runHarness(new FixtureAgent(), new Tracked(records), TASK, { maxCallsPerStep: 2 });
  assert.equal(result.reason, "tool_limit"); assert.equal(result.toolCalls, 1);
});

test("duplicate tool call IDs are rejected before side effects", async () => {
  const call = { id: "duplicate", name: "list_runs", arguments: "{}" };
  const result = await runHarness(new ReplayModel([{ kind: "tools", calls: [call, call] }]), new Tracked(records), TASK);
  assert.equal(result.status, "error"); assert.equal(result.toolCalls, 0); assert.equal(result.cleanup, "closed");
});

test("model errors close the environment", async () => {
  const env = new Tracked(records);
  const result = await runHarness(mock(async () => { throw new Error("fixture failure"); }), env, TASK);
  assert.equal(result.status, "error"); assert.equal(env.closed, true);
});

test("a model that ignores cancellation is bounded by its timeout", async () => {
  const env = new Tracked(records);
  const result = await runHarness(mock(async () => new Promise(() => {})), env, TASK,
    { modelTimeoutMs: 25, totalTimeoutMs: 500 });
  assert.equal(result.reason, "deadline"); assert.equal(env.closed, true);
});

test("the total run deadline also aborts an active model request", async () => {
  let signal: AbortSignal | undefined;
  const result = await runHarness(mock(async (_messages, _tools, active) => { signal = active; return new Promise(() => {}); }),
    new Tracked(records), TASK, { totalTimeoutMs: 25, modelTimeoutMs: 500 });
  assert.equal(result.reason, "deadline"); assert.equal(signal?.aborted, true);
});

test("tool timeouts produce error observations and preserve cleanup", async () => {
  class Slow extends Tracked {
    override tools(): Tool[] { return [{ definition: { name: "slow", description: "fixture", parameters: {} },
      execute: async () => new Promise(() => {}) }]; }
  }
  const result = await runHarness(new ReplayModel([{ kind: "tools", calls: [{ id: "slow-1", name: "slow", arguments: "{}" }] },
    { kind: "answer", text: answer }]), new Slow(records), TASK, { toolTimeoutMs: 25, maxRepairs: 0 });
  assert.equal(result.status, "failed");
  assert.equal((result.trace.find(event => event.type === "tool_result")!.data as {error:{code:string}}).error.code, "timeout");
});

test("open failure still attempts cleanup", async () => {
  class FailsOpen extends Tracked { override async open() { throw new Error("cannot open"); } }
  const env = new FailsOpen(records);
  const result = await runHarness(new FixtureAgent(), env, TASK);
  assert.equal(result.status, "error"); assert.equal(env.closed, true);
});

test("cleanup failure is reported even after successful verification", async () => {
  class FailsClose extends Tracked { override async close() { throw new Error("cannot close"); } }
  const result = await runHarness(new FixtureAgent(), new FailsClose(records), TASK);
  assert.equal(result.reason, "cleanup_error"); assert.equal(result.cleanup, "failed"); assert.equal(result.verification?.passed, true);
});

test("context budget can stop a run before the first model call", async () => {
  const result = await runHarness(new FixtureAgent(), new Tracked(records), TASK, { maxContextCharacters: 30 });
  assert.equal(result.reason, "context_limit"); assert.equal(result.modelCalls, 0); assert.equal(result.cleanup, "closed");
});

test("oversized tool output is not put into the model context", async () => {
  class Large extends Tracked {
    override tools(): Tool[] { return [{ definition: { name: "large", description: "fixture", parameters: {} },
      execute: async () => "x".repeat(5000) }]; }
  }
  const result = await runHarness(new ReplayModel([{ kind: "tools", calls: [{ id: "large-1", name: "large", arguments: "{}" }] },
    { kind: "answer", text: answer }]), new Large(records), TASK, { maxRepairs: 0 });
  assert.equal(JSON.stringify(result).includes("x".repeat(5000)), false);
  assert.equal((result.trace.find(event => event.type === "tool_result")!.data as {ok:boolean}).ok, false);
});

test("total budget is checked even when synchronous work delays timer callbacks", async () => {
  const model = mock(async () => {
    const until = performance.now() + 25;
    while (performance.now() < until) { /* simulate non-cooperative work */ }
    return { kind: "answer", text: answer };
  });
  const result = await runHarness(model, new Tracked(records), TASK, { totalTimeoutMs: 5 });
  assert.equal(result.reason, "deadline"); assert.equal(result.cleanup, "closed");
});

test("escaped tool error messages stay within the result budget", async () => {
  class BadTool extends Tracked {
    override tools(): Tool[] { return [{ definition: { name: "bad", description: "fixture", parameters: {} },
      execute: async () => { throw new Error('"'.repeat(1000)); } }]; }
  }
  let calls = 0;
  const model = mock(async messages => {
    if (calls++ === 0) return { kind: "tools", calls: [{ id: "bad-1", name: "bad", arguments: "{}" }] };
    const reply = messages.findLast(message => message.role === "tool")!;
    assert.ok(reply.content!.length <= 512);
    return { kind: "answer", text: answer };
  });
  await runHarness(model, new BadTool(records), TASK, { maxResultCharacters: 512, maxRepairs: 0 });
  assert.equal(calls, 2);
});
