import test from "node:test";
import assert from "node:assert/strict";
import { OpenRouterModel, parseResponse, wireMessages } from "../src/provider.js";
import { bounded } from "../src/deadline.js";

test("live adapter constructs the expected HTTP request without logging credentials", async () => {
  const request: typeof fetch = async (url, init) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(init?.method, "POST"); assert.equal(init?.redirect, "error");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    assert.equal(body.model, "test/model"); assert.equal(body.max_tokens, 512);
    assert.ok(Array.isArray(body.tools));
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "answer" } }] }));
  };
  const client = new OpenRouterModel("test/model", "unit-test-key", request);
  const result = await client.complete([{ role: "user", content: "question" }],
    [{ name: "read", description: "read", parameters: { type: "object" } }], new AbortController().signal);
  assert.deepEqual(result, { kind: "answer", text: "answer" });
});

test("tool IDs and results preserve the chat-completion protocol", () => {
  const messages = wireMessages([
    { role: "assistant", content: null, calls: [{ id: "id1", name: "read", arguments: "{}" }] },
    { role: "tool", callId: "id1", name: "read", content: "data" },
  ]);
  assert.deepEqual(messages, [
    { role: "assistant", content: null, tool_calls: [{ id: "id1", type: "function", function: { name: "read", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "id1", content: "data" },
  ]);
});

test("provider tool calls are parsed", () => {
  assert.deepEqual(parseResponse({ choices: [{ finish_reason: "tool_calls", message: { content: null,
    tool_calls: [{ id: "one", function: { name: "read", arguments: "{}" } }] } }] }),
  { kind: "tools", calls: [{ id: "one", name: "read", arguments: "{}" }], text: undefined });
});
for (const payload of [{}, { choices: [] }, { choices: [{ finish_reason: "length", message: { content: "partial" } }] },
  { choices: [{ finish_reason: "stop", message: { content: null } }] }]) {
  test("malformed or truncated provider replies are rejected: " + JSON.stringify(payload), () => assert.throws(() => parseResponse(payload)));
}
test("HTTP error bodies are not copied into errors", async () => {
  const client = new OpenRouterModel("test/model", "unit-test-key", async () => new Response("private error detail", { status: 401 }));
  await assert.rejects(client.complete([], [], new AbortController().signal), error =>
    error instanceof Error && error.message.includes("401") && !error.message.includes("private error"));
});
test("oversized provider bodies are rejected", async () => {
  const client = new OpenRouterModel("test/model", "unit-test-key", async () => new Response("x".repeat(256001)));
  await assert.rejects(client.complete([], [], new AbortController().signal), /256000/);
});
test("model cancellation is passed to the HTTP transport", async () => {
  let active: AbortSignal | undefined;
  const client = new OpenRouterModel("test/model", "unit-test-key", async (_url, init) => {
    active = init?.signal ?? undefined;
    return new Promise(() => {});
  });
  await assert.rejects(bounded(signal => client.complete([], [], signal), 25), /deadline/);
  assert.equal(active?.aborted, true);
});
test("live mode requires explicit credentials and a model ID", () => {
  assert.throws(() => new OpenRouterModel("", "key"), /requires/);
  assert.throws(() => new OpenRouterModel("model", ""), /requires/);
});

test("cancellation also releases a pending response-body reader", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  const client = new OpenRouterModel("test/model", "unit-test-key", async () => new Response(body));
  await assert.rejects(bounded(signal => client.complete([], [], signal), 25), /deadline/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, true);
});
