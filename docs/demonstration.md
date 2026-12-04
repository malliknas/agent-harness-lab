# Recorded harness demonstration

These runs were executed on December 5, 2026 using Node.js v24.19.0 on Windows. The agent and evaluation adapters were deterministic programs. No external model API was called, and the results are not a model-quality benchmark.

## Commands

```bash
npm ci
npm run demo -- --output runs/recorded-agent
npm run eval -- --allow-failures --output runs/recorded-eval
```

The commands require new output directories. Timing values in the saved traces vary between executions.

## Agent result

| Measurement | Observed value |
| --- | --- |
| Status | passed |
| Stop reason | verified |
| Model-adapter calls | 3 |
| Tool calls | 5 |
| Repair prompts | 0 |
| Environment cleanup | closed |

Returned answer:

```json
{"runId":"run-b","accuracy":0.88,"citations":["run-b"]}
```

The adapter first requested experiment IDs, then read all four records, then returned its answer. The record with accuracy 0.99 was excluded because its status was `failed`. The verifier checked the selected completed record, its exact accuracy, and evidence that the cited record had been read.

The [agent result](agent-result.json), [trace](agent-trace.jsonl), and [configuration](agent-config.json) contain the recorded events and input hash.

## Evaluation result

| Measurement | Observed value |
| --- | --- |
| Cases | 4 |
| Passed | 2 |
| Failed | 2 |
| Model errors | 0 |
| Pass rate | 50% |
| Mean score, including failures | 0.70 |

| Case | Score | Passed |
| --- | --- | --- |
| arithmetic | 1.00 | true |
| exact-word | 1.00 | true |
| concept-coverage | 0.80 | false |
| exact-format | 0.00 | false |

The concept-coverage response contains two of the three reference terms, producing token-set F1 of 0.8. The exact-format response contains an extra word boundary and fails exact comparison. These failures were deliberately included in the response fixture. `--allow-failures` changes the command's exit status without changing the scores.

The [evaluation report](evaluation.json) and [configuration](eval-config.json) contain per-case answers, scores, timing, and the input hash. Reference answers were not passed to the model adapter.

## Interpretation

The demonstration exercises the harness control flow, evidence checks, and scoring rules. It does not compare commercial models, establish hallucination rates, or demonstrate a general-purpose autonomous agent. The test suite separately exercises timeouts, cleanup errors, malformed calls, budget limits, and incorrect answers. Live-model testing remains separate from these fixture results.
