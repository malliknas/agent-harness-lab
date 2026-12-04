import { bounded } from "./deadline.js";
import { object } from "./environment.js";
import type { Model } from "./types.js";

export type Scorer = "exact" | "number" | "token_f1";
export type EvaluationCase = { id: string; prompt: string; expected: string; scorer: Scorer; threshold: number };
export type EvaluationRow = { id: string; answer: string | null; score: number | null; passed: boolean; elapsedMs: number; error?: string };
const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
const tokens = (text: string) => new Set(normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []);
function number(text: string): number | null {
  const value = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function score(actual: string, expected: string, scorer: Scorer): number {
  if (scorer === "exact") return Number(normalize(actual) === normalize(expected));
  if (scorer === "number") {
    const left = number(actual), right = number(expected);
    return Number(left !== null && right !== null && Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(right)));
  }
  if (scorer !== "token_f1") throw new Error("Unknown scorer.");
  const left = tokens(actual), right = tokens(expected);
  if (!right.size) throw new Error("Token-F1 expected output must contain a word or number.");
  if (!left.size) return 0;
  const overlap = [...left].filter(token => right.has(token)).length;
  return 2 * overlap / (left.size + right.size);
}

export function parseCases(text: string): EvaluationCase[] {
  const cases: EvaluationCase[] = [];
  const ids = new Set<string>();
  for (const [index, line] of text.split(/\r?\n/u).entries()) {
    if (!line.trim()) continue;
    let row: unknown;
    try { row = JSON.parse(line); } catch { throw new Error(`Evaluation line ${index + 1} is not valid JSON.`); }
    if (!object(row) || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id) ||
        typeof row.prompt !== "string" || !row.prompt.trim() || row.prompt.length > 8000 ||
        typeof row.expected !== "string" || !row.expected.trim() ||
        !["exact", "number", "token_f1"].includes(String(row.scorer))) throw new Error(`Invalid evaluation case at line ${index + 1}.`);
    const threshold = row.threshold ?? 1;
    if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error("Score threshold must be in [0,1].");
    if (row.scorer === "number" && number(row.expected) === null) throw new Error("Numeric expected output must be one finite number.");
    if (row.scorer === "token_f1" && !tokens(row.expected).size) throw new Error("Token-F1 expected output must contain a word or number.");
    ids.add(row.id);
    cases.push({ id: row.id, prompt: row.prompt, expected: row.expected, scorer: row.scorer as Scorer, threshold });
  }
  if (!cases.length) throw new Error("Evaluation dataset contains no cases.");
  return cases;
}

export async function evaluate(cases: readonly EvaluationCase[], model: Model, timeoutMs = 10000) {
  if (!cases.length) throw new Error("Evaluation dataset contains no cases.");
  const rows: EvaluationRow[] = [];
  for (const item of cases) {
    const started = performance.now();
    const row: EvaluationRow = { id: item.id, answer: null, score: null, passed: false, elapsedMs: 0 };
    try {
      const reply = await bounded(signal => model.complete([{ role: "user", content: item.prompt }], [], signal), timeoutMs);
      if (reply.kind !== "answer") throw new Error("Evaluation expects final text, not tool calls.");
      row.answer = reply.text;
      row.score = score(reply.text, item.expected, item.scorer);
      row.passed = row.score >= item.threshold;
    } catch (error) { row.error = error instanceof Error ? error.message : "Evaluation failed."; }
    row.elapsedMs = Math.round((performance.now() - started) * 100) / 100;
    rows.push(row);
  }
  const passed = rows.filter(row => row.passed).length;
  return { model: model.name, rows, summary: { total: rows.length, passed, failed: rows.length - passed,
    errors: rows.filter(row => row.error !== undefined).length,
    passRate: passed / rows.length, meanScore: rows.reduce((sum, row) => sum + (row.score ?? 0), 0) / rows.length } };
}
