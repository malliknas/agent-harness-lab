import { object } from "./environment.js";
import type { Message, Model, ModelTurn, ToolDefinition } from "./types.js";

/** A deterministic program, used to test orchestration; this is not an LLM. */
export class FixtureAgent implements Model {
  readonly name = "fixture-agent";
  #next = 0;
  async complete(messages: readonly Message[], _tools: readonly ToolDefinition[], signal: AbortSignal): Promise<ModelTurn> {
    signal.throwIfAborted();
    const results = messages.filter(message => message.role === "tool").map(message => {
      try { return { name: message.name, data: JSON.parse(message.content) as unknown }; }
      catch { return { name: message.name, data: null }; }
    });
    const listing = results.findLast(row => row.name === "list_runs" && object(row.data) && row.data.ok === true);
    const call = (name: string, args: unknown) => ({ id: `fixture-${++this.#next}`, name, arguments: JSON.stringify(args) });
    if (!listing || !object(listing.data) || !Array.isArray(listing.data.value)) return { kind: "tools", calls: [call("list_runs", {})] };
    const ids = listing.data.value.filter(row => object(row) && typeof row.id === "string").map(row => String((row as Record<string, unknown>).id));
    const read = new Map<string, Record<string, unknown>>();
    for (const row of results) {
      if (row.name === "read_run" && object(row.data) && row.data.ok === true && object(row.data.value) && typeof row.data.value.id === "string") {
        read.set(row.data.value.id, row.data.value);
      }
    }
    const missing = ids.filter(id => !read.has(id));
    if (missing.length) return { kind: "tools", calls: missing.slice(0, 4).map(id => call("read_run", { id })) };
    const best = [...read.values()].filter(row => row.status === "completed" && typeof row.accuracy === "number")
      .sort((a, b) => Number(b.accuracy) - Number(a.accuracy) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))[0];
    if (!best) throw new Error("Fixture has no completed experiment observation.");
    return { kind: "answer", text: JSON.stringify({ runId: best.id, accuracy: best.accuracy, citations: [best.id] }) };
  }
}

export class ReplayModel implements Model {
  readonly name = "scripted-replay";
  #index = 0;
  constructor(private readonly turns: ModelTurn[]) {}
  async complete(_messages: readonly Message[], _tools: readonly ToolDefinition[], signal: AbortSignal): Promise<ModelTurn> {
    signal.throwIfAborted();
    const turn = this.turns[this.#index++];
    if (!turn) throw new Error("Replay transcript is exhausted.");
    return structuredClone(turn);
  }
}

export class FixtureTextModel implements Model {
  readonly name = "fixture-responses";
  constructor(private readonly responses: Record<string, string>) {}
  async complete(messages: readonly Message[], _tools: readonly ToolDefinition[], signal: AbortSignal): Promise<ModelTurn> {
    signal.throwIfAborted();
    const prompt = messages.findLast(message => message.role === "user")?.content;
    if (typeof prompt !== "string" || !Object.hasOwn(this.responses, prompt)) throw new Error("No fixture response exists for this prompt.");
    return { kind: "answer", text: this.responses[prompt]! };
  }
}
