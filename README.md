# Agent Harness Lab

## Abstract

Agent Harness Lab is a TypeScript implementation of an agent harness and an evaluation harness. The agent harness manages model calls, tools, conversation state, execution limits, answer verification, and environment cleanup. The evaluation harness measures responses against reference cases using explicit scoring rules. Both can run with deterministic offline fixtures or an optional OpenRouter model adapter.

The project concerns the execution environment around a model. It does not train a language model or modify model weights.

## Objective

The objective is to examine how orchestration, bounded execution, and independent verification affect the completion of a tool-using task. The implementation separates model behavior from tool execution and separates a model's final answer from a verified result.

| Component | Agent harness | Evaluation harness |
| --- | --- | --- |
| Input | A task and an environment | JSONL cases with reference outputs |
| Model interaction | Repeated calls with tool observations | One independent call per case |
| State | Conversation turns and accumulated observations | A fresh prompt for each case |
| Verification | Structured answer and observed evidence | Exact, numerical, or token-set F1 scoring |
| Output | Status, answer, counts, and event trace | Per-case scores, failures, and summary |

## Installation

Use Node.js 24 and npm.

```bash
git clone https://github.com/malliknas/agent-harness-lab.git
cd agent-harness-lab
npm ci
```

## Offline agent demonstration

```bash
npm run demo
```

The included task selects the completed experiment with the highest validation accuracy from `fixtures/experiments.json`. A record marked `failed` has a higher numerical score than the valid records, so selecting the largest number alone is insufficient. Ties are resolved by experiment ID.

The offline adapter is a deterministic program that reads only the tool results supplied in its conversation. It is not a language model, and its success demonstrates harness behavior rather than reasoning ability. No model API is called in fixture mode.

The environment provides two read-only tools:

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_runs` | An empty object | Available experiment IDs and statuses |
| `read_run` | An object containing one `id` string | The selected experiment's data |

Each record has this structure:

```json
{
  "id": "run-a",
  "status": "completed",
  "accuracy": 0.81,
  "notes": "Synthetic experiment record."
}
```

IDs must be unique, accuracy must be a finite number in `[0, 1]`, and status must be `completed`, `failed`, or `running`. At least one completed experiment is required. The example accuracies are fictional record values.

To use another record collection:

```bash
npm run agent -- --dataset fixtures/experiments.json --max-steps 8 --max-tools 12 --output runs/custom-agent
```

## Agent methodology

The harness opens an environment and creates tools bound to that environment. It sends the task, instructions, and current conversation to the model. Tool calls are validated, executed within limits, and returned as structured observations. A final answer is passed to a verifier while the environment remains open. Cleanup is attempted on every execution path, including model errors, timeouts, and verification failures.

```mermaid
flowchart TD
    A[Task and configuration] --> B[Open environment and create tools]
    B --> C[Build bounded conversation context]
    C --> D[Request a model response]
    D --> E{Tool calls or final answer?}
    E -->|Tool calls| F[Validate and execute tools]
    F --> G[Append observations as a complete turn]
    G --> C
    E -->|Final answer| H[Verify selection, value, and observed citation]
    H -->|Pass| I[Close environment and save result]
    H -->|Fail with repair budget| J[Return verification feedback]
    J --> C
    H -->|Fail without repair budget| I
    C -->|Limit reached| I
```

### Step-by-step procedure

```mermaid
flowchart TD
    A[1. Receive the experiment-selection task] --> B[2. Ask the model which information it needs]
    B --> C[3. List the available experiment IDs]
    C --> D[4. Read the experiment records through tools]
    D --> E[5. Give the observed data back to the model]
    E --> F[6. Receive a structured answer with a citation]
    F --> G[7. Compare the answer with the authoritative records]
    G --> H[8. Repair within limits or return the verified result]
    H --> I[9. Close the environment and record the trace]
```

The verifier checks the experiment ID, its numerical accuracy, and a citation to a successfully read record. A plausible answer containing a number does not satisfy this verification rule. Even a correct guess fails if the required observation is missing.

## Limits and context handling

| Limit | Default |
| --- | --- |
| Model calls | 8 |
| Total tool calls | 12 |
| Tool calls in one model response | 6 |
| Verification repair prompts | 1 |
| Serialized conversation size | 16,000 characters |
| Tool result size | 4,000 characters |
| Tool argument size | 2,000 characters |
| Model-call timeout | 10 seconds |
| Tool and verification timeout | 2 seconds |
| Total agent deadline | 30 seconds |
| Cleanup timeout | 1 second |

Limits are enforced by the harness rather than by prompt wording alone. A batch exceeding the tool-call allowance is rejected before any tool in that batch executes. Malformed arguments and unknown tools are represented as error observations. Duplicate tool-call IDs produce an execution error.

Context reduction preserves the initial instructions and task. It removes complete older exchanges, retaining each assistant tool-call message with all its tool results. If the pinned context or most recent complete exchange cannot fit, the run stops with `context_limit`. Character counts are a message-size measure, not an exact token count or a monetary budget.

Timeouts propagate cancellation to model and tool implementations. JavaScript cannot forcibly interrupt synchronous code or arbitrary code that ignores cancellation. Elapsed-time checks classify overruns after control returns. The included tools operate on an in-memory snapshot of the supplied records.

## Evaluation methodology

```bash
npm run eval -- --allow-failures
```

`fixtures/cases.jsonl` contains prompts, reference outputs, scorer names, and optional pass thresholds. `fixtures/responses.json` contains deterministic responses for the offline adapter. Expected answers are used only by the evaluator and are not included in model requests.

```json
{"id":"example","prompt":"Return only the number equal to 7 plus 5.","expected":"12","scorer":"number","threshold":1}
```

| Scorer | Rule |
| --- | --- |
| `exact` | Compare after Unicode NFKC normalization, lowercasing, trimming, and whitespace normalization |
| `number` | Require one finite decimal or scientific-notation number and compare with relative tolerance `1e-9` |
| `token_f1` | Compute F1 over sets of normalized word and number tokens |

The numeric scorer rejects empty strings and answers containing additional text. Token-set F1 records partial overlap and ignores repeated occurrences of the same token. It does not assess factual correctness, negation, or semantic equivalence.

The supplied response fixtures intentionally contain two failing cases. `npm run eval` therefore exits with status `1`. `--allow-failures` preserves the same scores and failure counts while allowing a zero process exit status for demonstrations. Model errors remain in the total-case denominator and contribute zero to the mean score.

## Optional live model API

Create `.env` from `.env.example` and set `OPENROUTER_API_KEY`. Supply a tool-capable model ID through `--model` or the `MODEL` environment variable. Replace `provider/model-id` with an available model ID for the account.

```bash
npm run agent -- --provider openrouter --model "provider/model-id"
npm run eval -- --provider openrouter --model "provider/model-id" --dataset fixtures/cases.jsonl
```

The adapter uses the [OpenRouter chat-completion API](https://openrouter.ai/docs/api_reference/overview). It passes cancellation to HTTP requests, preserves tool-call IDs, rejects incomplete responses, and limits response bodies to 256,000 bytes. HTTP error bodies and authentication headers are not written to traces.

The live adapter is tested with mocked HTTP responses. No paid model request was made for the recorded demonstration, and those fixtures do not establish live-model performance. Live requests are subject to the selected provider's availability and account usage charges.

## Saved runs

Each command creates a new output directory. Existing directories are preserved.

```text
runs/<agent-run>/
  config.json
  result.json
  trace.jsonl

runs/<evaluation-run>/
  config.json
  evaluation.json
```

Configuration includes the input dataset hash, adapter name, runtime, and selected limits. Agent traces record model responses, tool observations, verification feedback, stop events, and cleanup. Traces may contain the input records and model-generated content. Run directories and `.env` files are excluded from Git tracking.

Process exit codes are `0` for a verified agent result or passing evaluation, `1` for an unsuccessful agent run or evaluation failures, and `2` for command or configuration errors. Evaluation's `--allow-failures` option changes only its process exit policy.

## Recorded results

The [demonstration report](docs/demonstration.md) includes an actual offline agent result, an event trace, and the four-case evaluation report. These are software integration results using scripted adapters.

## Validation

```bash
npm run typecheck
npm test
```

Tests cover evidence requirements, numerical verification, repair feedback, call limits, deadlines, cleanup, context grouping, argument validation, scoring, HTTP request formatting, cancellation, and CLI exit behavior. GitHub Actions runs type checking, tests, the offline agent, and the fixture evaluation.

## Project structure

```text
src/
  engine.ts        # agent lifecycle and control loop
  environment.ts   # read-only experiment environment and verifier
  context.ts       # conversation window management
  deadline.ts      # operation deadlines and cancellation
  models.ts        # offline fixture and replay adapters
  provider.ts      # optional live HTTP adapter
  evaluation.ts    # reference-case validation and scoring
  cli.ts           # commands and output records
  types.ts         # component interfaces
fixtures/          # synthetic records, evaluation cases, and responses
tests/             # automated checks
docs/              # recorded demonstration
```

Additional tasks can implement the `Environment` interface with their own tools, instructions, and verifier. Model implementations satisfy the `Model` interface. Both are injected into `runHarness` without requiring a specific provider SDK.

## Limitations

- The included agent environment solves a constrained experiment-selection task.
- The offline adapter is scripted and cannot establish general reasoning quality.
- Verification checks only the defined task contract.
- Prompt instructions do not provide a security boundary against untrusted executable adapters or tools.
- Cancellation is cooperative, and cleanup failures are reported rather than hidden.
- Context reduction can discard information needed by later model calls.
- Lexical evaluation scores do not replace semantic evaluation or independent benchmarks.
- Live API behavior and real-model performance require separate testing with user-supplied credentials.

## Licensing

See [LICENSE](LICENSE).
