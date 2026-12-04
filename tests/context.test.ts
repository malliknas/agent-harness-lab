import test from "node:test";
import assert from "node:assert/strict";
import { contextWindow } from "../src/context.js";
import type { Message } from "../src/types.js";

test("context reduction keeps pinned instructions and complete tool exchanges", () => {
  const pinned: Message[] = [{ role: "system", content: "instructions" }, { role: "user", content: "task" }];
  const group = (id: string): Message[] => [
    { role: "assistant", content: null, calls: [{ id, name: "read", arguments: "{}" }] },
    { role: "tool", callId: id, name: "read", content: "data".repeat(20) },
  ];
  const old = group("old"), recent = group("recent");
  const limit = JSON.stringify([...pinned, ...recent]).length;
  const selected = contextWindow(pinned, [old, recent], limit);
  assert.deepEqual(selected, [...pinned, ...recent]);
  selected[0]!.content = "changed";
  assert.equal(pinned[0]!.content, "instructions");
});

test("an oversized latest exchange is rejected rather than partially cut", () => {
  const pinned: Message[] = [{ role: "system", content: "instructions" }];
  assert.throws(() => contextWindow(pinned, [[{ role: "user", content: "x".repeat(500) }]], 100), /context_limit/);
});
