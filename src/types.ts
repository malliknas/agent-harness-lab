export type ToolCall = { id: string; name: string; arguments: string };
export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; calls?: ToolCall[] }
  | { role: "tool"; callId: string; name: string; content: string };

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};
export type Tool = {
  definition: ToolDefinition;
  execute: (args: unknown, signal: AbortSignal) => Promise<unknown>;
};
export type ModelTurn =
  | { kind: "answer"; text: string }
  | { kind: "tools"; calls: ToolCall[]; text?: string };
export interface Model {
  readonly name: string;
  complete(messages: readonly Message[], tools: readonly ToolDefinition[], signal: AbortSignal): Promise<ModelTurn>;
}
export type ToolObservation = {
  callId: string;
  name: string;
  args: unknown;
  ok: boolean;
  value?: unknown;
  error?: { code: string; message: string };
};
export type Verification = { passed: boolean; reason: string };
export interface Environment {
  readonly instructions?: string;
  open(signal: AbortSignal): Promise<void>;
  tools(): Tool[];
  verify(answer: string, observations: readonly ToolObservation[], signal: AbortSignal): Promise<Verification>;
  close(): Promise<void>;
}
export type TraceEvent = { sequence: number; elapsedMs: number; type: string; data: unknown };
export type RunResult = {
  status: "passed" | "failed" | "stopped" | "error";
  reason: string;
  answer: string | null;
  verification: Verification | null;
  modelCalls: number;
  toolCalls: number;
  repairs: number;
  cleanup: "closed" | "failed";
  trace: TraceEvent[];
};
