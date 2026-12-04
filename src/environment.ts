import type { Environment, Tool, ToolObservation, Verification } from "./types.js";

export type Experiment = { id: string; status: "completed" | "failed" | "running"; accuracy: number; notes: string };
export const TASK = "Find the completed experiment with the highest validation accuracy. " +
  "If accuracies tie, choose the lexicographically smallest ID. Return JSON with runId, accuracy, and citations of records read.";
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function experiments(value: unknown): Experiment[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1000) throw new Error("Dataset must contain 1 to 1000 experiment records.");
  const ids = new Set<string>();
  const records: Experiment[] = value.map(row => {
    if (!object(row) || typeof row.id !== "string" || !/^[\w-]{1,64}$/.test(row.id) || ids.has(row.id) ||
        !["completed", "failed", "running"].includes(String(row.status)) || typeof row.accuracy !== "number" ||
        !Number.isFinite(row.accuracy) || row.accuracy < 0 || row.accuracy > 1 || typeof row.notes !== "string" || row.notes.length > 3000) {
      throw new Error("Each experiment needs a unique ID, valid status, accuracy in [0,1], and notes of at most 3000 characters.");
    }
    ids.add(row.id);
    return { id: row.id, status: row.status as Experiment["status"], accuracy: row.accuracy, notes: row.notes };
  });
  if (!records.some(row => row.status === "completed")) throw new Error("Dataset needs at least one completed experiment.");
  return records;
}

export class ExperimentEnvironment implements Environment {
  readonly instructions = "Return a JSON object with runId, accuracy, and citations (an array of experiment IDs). " +
    "Only completed experiments are eligible. Read records before citing them. Tools are read-only.";
  #records: Experiment[];
  #opened = false;
  constructor(records: unknown) { this.#records = experiments(records); }
  async open(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.#opened) throw new Error("Environment is already open.");
    this.#opened = true;
  }
  #ready(signal: AbortSignal): void {
    signal.throwIfAborted();
    if (!this.#opened) throw new Error("Environment is closed.");
  }
  tools(): Tool[] {
    if (!this.#opened) throw new Error("Open the environment before creating its tools.");
    return [{
      definition: { name: "list_runs", description: "List available experiment IDs and statuses.",
        parameters: { type: "object", properties: {}, required: [], additionalProperties: false } },
      execute: async (args, signal) => {
        this.#ready(signal);
        if (!object(args) || Object.keys(args).length) throw new Error("list_runs expects an empty object.");
        return this.#records.map(({ id, status }) => ({ id, status }));
      },
    }, {
      definition: { name: "read_run", description: "Read the accuracy and notes for an experiment ID.",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } },
      execute: async (args, signal) => {
        this.#ready(signal);
        if (!object(args) || Object.keys(args).length !== 1 || typeof args.id !== "string") throw new Error("read_run expects only an id string.");
        const record = this.#records.find(row => row.id === args.id);
        if (!record) throw new Error("Experiment ID does not exist.");
        return structuredClone(record);
      },
    }];
  }
  async verify(answer: string, observations: readonly ToolObservation[], signal: AbortSignal): Promise<Verification> {
    this.#ready(signal);
    let parsed: unknown;
    try { parsed = JSON.parse(answer); } catch { return { passed: false, reason: "Answer must be valid JSON." }; }
    if (!object(parsed) || typeof parsed.runId !== "string" || typeof parsed.accuracy !== "number" ||
        !Number.isFinite(parsed.accuracy) || !Array.isArray(parsed.citations) || !parsed.citations.every(id => typeof id === "string")) {
      return { passed: false, reason: "Answer must contain runId, numerical accuracy, and a citations array." };
    }
    const eligible = this.#records.filter(row => row.status === "completed").sort((a, b) =>
      b.accuracy - a.accuracy || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const expected = eligible[0]!;
    if (parsed.runId !== expected.id) return { passed: false, reason: "Selected experiment is not the highest-accuracy completed experiment." };
    if (Math.abs(parsed.accuracy - expected.accuracy) > 1e-9) return { passed: false, reason: "Accuracy does not match the selected record." };
    const observed = observations.some(event => event.ok && event.name === "read_run" && object(event.value) &&
      event.value.id === expected.id && event.value.accuracy === expected.accuracy);
    if (!observed || !parsed.citations.includes(expected.id)) return { passed: false, reason: "The selected record must be successfully read and cited." };
    return { passed: true, reason: "Selection, accuracy, and observed citation match the records." };
  }
  async close(): Promise<void> { this.#opened = false; }
}
