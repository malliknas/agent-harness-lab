import { object } from "./environment.js";
import type { Message, Model, ModelTurn, ToolDefinition } from "./types.js";

export function wireMessages(messages: readonly Message[]): unknown[] {
  return messages.map(message => {
    if (message.role === "tool") return { role: "tool", tool_call_id: message.callId, content: message.content };
    if (message.role === "assistant") return { role: "assistant", content: message.content,
      ...(message.calls ? { tool_calls: message.calls.map(call => ({ id: call.id, type: "function",
        function: { name: call.name, arguments: call.arguments } })) } : {}) };
    return message;
  });
}

export function parseResponse(payload: unknown): ModelTurn {
  if (!object(payload) || !Array.isArray(payload.choices) || !object(payload.choices[0])) throw new Error("Provider returned no completion choice.");
  const choice = payload.choices[0];
  if (choice.finish_reason !== "stop" && choice.finish_reason !== "tool_calls") throw new Error("Provider completion ended without a complete answer or tool call.");
  if (!object(choice.message)) throw new Error("Provider returned an invalid assistant message.");
  const message = choice.message;
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    const calls = message.tool_calls.map(call => {
      if (!object(call) || typeof call.id !== "string" || !call.id || !object(call.function) ||
          typeof call.function.name !== "string" || !call.function.name || typeof call.function.arguments !== "string") throw new Error("Provider returned an invalid tool call.");
      return { id: call.id, name: call.function.name, arguments: call.function.arguments };
    });
    return { kind: "tools", calls, text: typeof message.content === "string" ? message.content : undefined };
  }
  if (choice.finish_reason !== "stop" || typeof message.content !== "string" || !message.content.trim()) throw new Error("Provider returned no final text.");
  return { kind: "answer", text: message.content };
}

export class OpenRouterModel implements Model {
  readonly name: string;
  constructor(private readonly model: string, private readonly apiKey: string,
              private readonly request: typeof fetch = fetch) {
    if (!model.trim() || !apiKey.trim()) throw new Error("Live mode requires a model ID and OPENROUTER_API_KEY.");
    this.name = model;
  }
  async complete(messages: readonly Message[], tools: readonly ToolDefinition[], signal: AbortSignal): Promise<ModelTurn> {
    const response = await this.request("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: this.model, messages: wireMessages(messages), max_tokens: 512, temperature: 0,
        ...(tools.length ? { tools: tools.map(tool => ({ type: "function", function: tool })) } : {}) }),
    });
    if (!response.ok) throw new Error(`Model provider returned HTTP ${response.status}.`);
    if (!response.body) throw new Error("Model provider returned an empty body.");
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const chunk = await reader.read();
        signal.throwIfAborted();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 256000) { await reader.cancel(); throw new Error("Provider response exceeds 256000 bytes."); }
        chunks.push(chunk.value);
      }
    } finally { signal.removeEventListener("abort", cancel); reader.releaseLock(); }
    return parseResponse(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
  }
}
