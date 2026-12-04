import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { runHarness } from "./engine.js";
import { ExperimentEnvironment, TASK, object } from "./environment.js";
import { evaluate, parseCases } from "./evaluation.js";
import { FixtureAgent, FixtureTextModel } from "./models.js";
import { OpenRouterModel } from "./provider.js";
import type { Model } from "./types.js";

const HELP = `Usage: node dist/src/cli.js agent|eval [options]
  --provider fixture|openrouter  Default: fixture (no network)
  --model <provider/model>       Required in live mode, or set MODEL
  --dataset <path>               Experiment JSON (agent) or case JSONL (eval)
  --responses <path>             Fixture response map for evaluation
  --output <new-directory>       Save results; existing directories are preserved
  --max-steps <integer>          Agent model-call limit; default 8
  --max-tools <integer>          Agent tool-call limit; default 12
  --timeout-ms <integer>         Agent run / evaluation case deadline; default 30000
  --allow-failures              Evaluation: exit zero even when cases fail
  --help`;

function positive(value: string | undefined, fallback: number): number {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Limits must be positive integers.");
  return number;
}
async function json(path: string): Promise<unknown> { return JSON.parse(await readFile(path, "utf8")); }
async function save(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (!argv.length || argv[0] === "--help") { console.log(HELP); return 0; }
  const command = argv[0];
  if (command !== "agent" && command !== "eval") throw new Error("Choose agent or eval. Use --help for usage.");
  const { values } = parseArgs({ args: argv.slice(1), options: {
    provider: { type: "string", default: "fixture" }, model: { type: "string" }, dataset: { type: "string" },
    responses: { type: "string" }, output: { type: "string" }, "max-steps": { type: "string" },
    "max-tools": { type: "string" }, "timeout-ms": { type: "string" },
    "allow-failures": { type: "boolean", default: false }, help: { type: "boolean", default: false },
  }, strict: true });
  if (values.help) { console.log(HELP); return 0; }
  if (values.provider !== "fixture" && values.provider !== "openrouter") throw new Error("Provider must be fixture or openrouter.");
  const timeout = positive(values["timeout-ms"], 30000);
  const maxSteps = positive(values["max-steps"], 8), maxTools = positive(values["max-tools"], 12);
  const dataset = values.dataset ?? (command === "agent" ? "fixtures/experiments.json" : "fixtures/cases.jsonl");
  const input = await readFile(dataset, "utf8");
  let model: Model;
  if (values.provider === "openrouter") model = new OpenRouterModel(values.model ?? process.env.MODEL ?? "", process.env.OPENROUTER_API_KEY ?? "");
  else if (command === "agent") model = new FixtureAgent();
  else {
    const responses = await json(values.responses ?? "fixtures/responses.json");
    if (!object(responses) || !Object.values(responses).every(value => typeof value === "string")) throw new Error("Fixture responses must be a prompt-to-string JSON object.");
    model = new FixtureTextModel(responses as Record<string, string>);
  }
  // Validate data before creating any output directory or making a model call.
  const environment = command === "agent" ? new ExperimentEnvironment(JSON.parse(input)) : null;
  const cases = command === "eval" ? parseCases(input) : null;
  const output = resolve(values.output ?? `runs/${command}-${randomUUID()}`);
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output); // Exclusive creation: never overwrite a previous run.
  await save(resolve(output, "config.json"), { command, provider: values.provider, model: model.name,
    node: process.version, dataset, datasetSha256: createHash("sha256").update(input).digest("hex"), timeoutMs: timeout, maxSteps, maxTools });
  if (environment) {
    const result = await runHarness(model, environment, TASK, { totalTimeoutMs: timeout, maxSteps, maxToolCalls: maxTools });
    await save(resolve(output, "result.json"), result);
    await writeFile(resolve(output, "trace.jsonl"), result.trace.map(event => JSON.stringify(event)).join("\n") + "\n", "utf8");
    console.log(JSON.stringify({ output, status: result.status, reason: result.reason, answer: result.answer,
      modelCalls: result.modelCalls, toolCalls: result.toolCalls }, null, 2));
    return result.status === "passed" ? 0 : 1;
  }
  const report = await evaluate(cases!, model, timeout);
  await save(resolve(output, "evaluation.json"), report);
  console.log(JSON.stringify({ output, ...report.summary }, null, 2));
  return report.summary.failed && !values["allow-failures"] ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error(error instanceof Error ? error.message : "Command failed.");
    process.exitCode = 2;
  });
}
