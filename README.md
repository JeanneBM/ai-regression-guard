# Repeat-Aware Eval Gate

**Catch regressions on individual questions before merging a change to your AI system.** Repeat-Aware Eval Gate compares two saved JSON evaluation reports and shows reviewers which questions crossed a quality, reliability or cost threshold. For repeated trials, it compares per-question averages and checks that enough attempts completed. It runs offline on Node.js 24 with no external dependencies or model calls.

## GitHub Actions

This example pins `v1.0.0`, which uses the earlier report title. Review the pinned code before enforcing the gate. Supply a trusted baseline and policy, and generate the candidate separately. A new question with no matching baseline returns `INCONCLUSIVE`. Add its approved baseline measurements before comparing the expanded suite.

```yaml
- name: Compare AI evaluations
  id: guard
  uses: JeanneBM/ai-regression-guard@e318e6a711a243ab426dfff36245de0dbef3ca8f
  with:
    baseline: eval/baseline.json
    current: eval/current.json
    policy: eval/policy.json
    fail-on-regression: 'true'
```

The action writes a job summary with up to 100 findings and outputs verdict, regressions and incomplete. The last two count distinct groups and may overlap. Configure a required check to enforce the gate. Keep sensitive data out of labels and file paths.

## Why run this check in CI?

Imagine a pull request that shortens a RAG assistant’s prompt. Two answers now include the required citation, but a third drops the citation for a legal exception. A check that only asks whether overall coverage improved would pass this change.

The [synthetic demo PR](https://github.com/JeanneBM/regulatory-rag-assistant-v3/pull/30) illustrates that trade-off with three attempts per question.

| Required citation present | Baseline | Candidate | Change |
|---|---:|---:|---|
| X01 | 3/3 | 0/3 | Lost on every attempt |
| X02 | 0/3 | 3/3 | Gained |
| X03 | 0/3 | 3/3 | Gained |
| **Overall** | **3/9** | **6/9** | **Coverage doubled** |

The [failed check](https://github.com/JeanneBM/regulatory-rag-assistant-v3/actions/runs/52504788819/job/162435518542) produced the following result, shown here with the current report title.

```text
## Repeat-Aware Eval Gate · REGRESSION

Baseline groups **3** · Regressed **1** · Incomplete **0**

| Group | Verdict | Detail |
|---|---|---|
| X01 | REGRESSION | exception_cited 3/3 → 0/3 |
```

The reviewer can inspect X01 immediately. Did retrieval still return the exception? If so, did the answer cite it? Those questions help the team decide what to fix before shipping.

## Where it fits in your pipeline

1. **Evaluate the proposed change.** Run the same questions and scoring rules used for the trusted baseline. Your evaluator reads the answers and records metrics such as citation coverage and cost.
2. **Compare reports on every pull request.** Add the [GitHub Actions step](#github-actions) after evaluation. Keep the approved baseline and policy outside the proposed change’s control. Reviewers get the same thresholds and a list of affected questions on every run.
3. **Decide whether to ship.** Require the check for merges or make deployment depend on its success. With default settings, a regression fails the job. An INCONCLUSIVE or INVALID verdict also fails the job, even with `fail-on-regression: false`.

**Before requiring a green check**, set `minValue` for critical higher-is-better metrics and `maxValue` for costs. If every baseline attempt ended in AGENT_FAIL, the gate skips the comparison and adds a note. Three completed candidate scores of zero can then pass without a floor. A positive floor blocks that result.

**What to do when the check fails**

| Verdict | Next step |
|---|---|
| REGRESSION | Inspect the flagged answers, retrieved sources or costs. Fix the change or explicitly review the trade-off before updating the baseline. |
| INCONCLUSIVE | Check for missing questions, timeouts or too few completed attempts. Restore sufficient evidence and rerun. |
| INVALID | Correct the input files, suite identifiers or policy before comparing again. |

The gate can only detect changes your evaluator measures. A citation score alone cannot establish that the answer interpreted the exception correctly. To track completeness, have the evaluator score each required element and include those metrics in the policy. The gate identifies where scores changed. Diagnosing the cause requires the underlying answers and traces.

Before making the check mandatory, [calibrate tolerances](#calibrate-before-blocking-merges) on repeated runs of an unchanged system. Model outputs can vary even when the code stays the same.

## Try it locally

The bundled example uses one attempt per question. Overall citation coverage rises from 1/3 to 2/3. Expect one regression on X01 and exit code 1.

    node --test
    node index.js examples/baseline.json examples/candidate.json examples/policy.json

In a separate local Regulatory RAG v3 comparison, turning off exception linking caused regressions on **6 of 8 questions**. This describes one comparison. Repeated measurements are needed to judge stability. The original reports stay outside this repository.

## Replay real Regulatory RAG v3 measurements

Run `node --test v3.test.js` to replay **48 recorded trials** offline. Both batches used Azure OpenAI `gpt-4.1-mini` (model version `2025-04-14`) with exception linking enabled.

| Batch (UTC) | Recorded RAG v3 commit |
|---|---|
| Baseline · 2026-12-14 | `8329e4445a91ca3f6a199a8a8ec70aa979d1c347` |
| Candidate · 2026-12-15 | `602a3d0f4369cf5891b15f87c8209b2e40ea8877` |

The baseline’s [public snapshot](https://github.com/JeanneBM/regulatory-rag-assistant-v3/commit/d5566fb1756b7ded3f3197b25c36a92e22d2b8a1) has the same Git tree under a different commit ID.

The [14 December baseline](https://github.com/JeanneBM/regulatory-rag-assistant-v3/blob/cea050b3fece200abdf6c9ac9d4e2cc3820e81e0/evidence/final240-2026-12-14.md) and [15 December candidate](https://github.com/JeanneBM/regulatory-rag-assistant-v3/blob/cea050b3fece200abdf6c9ac9d4e2cc3820e81e0/evidence/release-validation-2026-12-15.md) used the same corpus and plan. Each ran eight exception questions three times. A hit requires citations for **all** required units.

| Full citations | Baseline | Candidate |
|---|---:|---:|
| X03 | 2/3 | 3/3 |
| X07 | 0/3 | 0/3 |
| Other six questions | 18/18 | 18/18 |
| Total | 20/24 | 21/24 |

**X07 failed the absolute floor. Its full citation score stayed at 0/3.** The [measurement extract](examples/v3-measurements.json) includes both replay policies. Both check only `exception_cited` with `direction: higher`, `minRepeats: 3` and `tolerance: 0`.

- `changeOnly` returns **PASS** because no question lost full coverage.
- `withFloor` adds `minValue: 0.6`, requiring at least two hits in three attempts. The gate labels the persistent X07 violation **REGRESSION** even though the baseline also failed the floor.

X07 had partial citations in two baseline attempts and one candidate attempt, a distinction the binary full-coverage metric cannot capture.

```text
X07 | REGRESSION | exception_cited 0/3 violates minValue 0.6 (baseline also violated this limit at 0/3)
```

The [test](v3.test.js) runs the actual `regrag.js` CLI and checks both verdicts. CI passes when it reproduces them. The [measurement extract](examples/v3-measurements.json) retains the source digests and the fields needed from each archive’s `regression/results.jsonl`. Rows contain case ID, repeat, status, retrieved, fully cited, cited units and required units. The converter receives one report per repeat, keyed by batch UTC plus the recorded repeat number. Raw answers stay outside this repository.

**Verification limits.** Each `archive_sha256` lets someone with the private ZIP check that its bytes match the recorded digest. The other digests identify the corpus, evaluation plan and canonical result rows. Readers can reproduce both verdicts from the public extract. Without the private source files they cannot independently verify that the extract faithfully represents those files.

## Use repeated evaluations

Give each question a stable ID and append a numeric repetition suffix, e.g. X07-r1, X07-r2, X07-r3. By default the gate strips the final -rN and compares arithmetic means per question. For binary values these are success rates. Moving a hit between repetitions cannot cause a regression. A change from 1/3 to 2/3 passes a higher-is-better rule.

For noisy citation measurements use [this policy](examples/repeated-policy.json).

```json
{
  "exception_cited": {"direction":"higher","tolerance":0.5,"minRepeats":3}
}
```

With three completed runs, 3/3 → 2/3 passes and 3/3 → 1/3 fails. The tolerance is an absolute difference of 50 percentage points. A drop of exactly the tolerance passes. With fewer than three candidate measurements the result is INCONCLUSIVE. Attempts that end in AGENT_FAIL do not count as measurements, so leave a margin, for example five attempts with minRepeats 3. This rule also allows 1/3 → 0/3. Choose thresholds using repeated unchanged runs before blocking merges. Sampling noise can still trigger alerts. No significance test is performed.

Agents that sometimes fail need a tolerance too. By default any increase in AGENT_FAIL is a regression. The reserved policy key AGENT_FAIL sets the allowed increase in the share of failed attempts, from 0 to 1.

```json
{
  "AGENT_FAIL": {"tolerance":0.2},
  "exception_cited": {"direction":"higher","tolerance":0.5,"minRepeats":3}
}
```

With five attempts this accepts one extra failure and rejects two.

By default a single timeout makes the comparison INCONCLUSIVE. Add `"TIMEOUT":{"tolerance":0.1}` to allow up to 10% timeouts per question on **each** side. This cap allows one timeout in ten attempts. Tolerated timeouts appear in the report and supply no measurements. They never count as AGENT_FAIL or qualify a baseline for repair. SETUP_FAIL and INCONCLUSIVE remain blocking.

**Migration from the first prototype** · Counts now refer to groups. To keep exact ID pairing, set `"grouping":"trial"` at the top level in both reports. Without suffixes each ID remains a separate group. The summary warns whenever it strips a suffix. Use trial grouping for distinct IDs such as model-r1 and model-r2. Do not mix X07 and X07-r1 in one report.

## Set absolute quality and cost limits

A repaired agent can complete every trial and still give poor answers. Add optional inclusive limits to the **candidate mean per question**. The [bounded policy](examples/bounded-policy.json) requires at least 60% citation coverage over ten or more completed measurements and caps mean cost at USD 0.02. Relative tolerance affects only the comparison with the baseline. Both bounds always use the metric's original units.

```json
{
  "AGENT_FAIL": {"tolerance":0.2},
  "exception_cited": {"direction":"higher","tolerance":0.5,"minRepeats":10,"minValue":0.6},
  "cost_usd": {"direction":"lower","relative":true,"tolerance":0.2,"maxValue":0.02}
}
```

Schedule extra attempts on both sides, for example 13 for a minimum of 10. The failure tolerance permits two extra failures in 13 attempts. It never lowers the evidence minimum.

Binary thresholds move in steps. With three measurements a floor of 0.7 requires 3/3, because 2/3 is below 0.7. The example above accepts 6/10 and rejects 5/10. With fewer than ten candidate measurements the citation floor is skipped and the usual insufficient-evidence and failure rules apply. If the candidate has ten measurements and the baseline has only nine due to an agent failure, the floor still applies to the candidate.

An absolute limit can block an unchanged run. When both sides have enough evidence and violate the same bound, the report adds a note such as `exception_cited 5/10 violates minValue 0.6 (baseline also violated this limit at 5/10)`. The verdict remains REGRESSION and the exit code is unchanged. For change-only checks, omit the absolute bounds. Bounds must be finite numbers with minValue ≤ maxValue. One group counts once even if multiple rules fail.

## Calibrate before blocking merges

Run `node calibrate.js` to enumerate all pairs of binary hit counts through the actual comparison code. The tables use independent binomial probabilities, without random sampling or model calls. Each side is freshly sampled. Each question has one higher-is-better metric, equal numbers of completed attempts and no infrastructure or agent failures. The suite column assumes eight independent questions with identical unchanged success probabilities. Detection counts only an alarm on the changed question.

### A drop from 90% to 40%

All three configurations use absolute tolerance 0.5. The true drop is exactly on the allowed boundary, so the difference rule alone can miss it. Unchanged runs use 90% on both sides.

**Difference rule only** · `node calibrate.js`

| Repeats per side | Unchanged, one question | Unchanged, any of 8 | Detection, one changed question |
|---:|---:|---:|---:|
| 3 | 2.065% | 15.378% | 52.488% |
| 5 | 0.521% | 4.090% | 51.925% |
| 10 | 0.005% | 0.044% | 40.399% |
| 20 | &lt;0.001% | &lt;0.001% | 43.193% |

**Example citation rule with a 60% floor** · `node calibrate.js --min-value 0.6 --repeats 10,20`

| Repeats per side | Unchanged, one question | Unchanged, any of 8 | Detection, one changed question |
|---:|---:|---:|---:|
| 10 | 0.163% | 1.300% | 83.376% |
| 20 | 0.006% | 0.048% | 94.347% |

At ten completed repeats the chance of an alarm across eight unchanged questions is 1.300%. Detection on the changed question is 83.376%. This calculation isolates citation coverage and excludes the separate cost rule.

**With a 70% floor** · `node calibrate.js --min-value 0.7`

| Repeats per side | Unchanged, one question | Unchanged, any of 8 | Detection, one changed question |
|---:|---:|---:|---:|
| 3 | 27.100% | 92.023% | 93.600% |
| 5 | 8.146% | 49.326% | 91.296% |
| 10 | 1.280% | 9.789% | 94.524% |
| 20 | 0.239% | 1.893% | 99.353% |

At ten repeats the floor raises detection from 40.399% to 94.524% and the unchanged suite alarm rate from 0.044% to 9.789%. In this scenario twenty repeats with the floor keep the suite alarm rate below 2% while detecting over 99% of drops. These are model-based estimates. Check repeated unchanged runs from your own system, especially if questions share failure modes or you reuse a fixed baseline.

### How often do agent failures block an unchanged suite?

Run `node calibrate-failures.js`. This separate calculation holds citation coverage at 1 and cost at USD 0.01 for every completed attempt. It enumerates independent AGENT_FAIL counts on both sides for eight independent questions using the bounded policy with the indicated tolerance. The 1.300% citation estimate above excludes these failures.

| Attempts per side | Failure probability | Tolerance | Any failure increase over tolerance | Suite REGRESSION | Suite INCONCLUSIVE |
|---:|---:|---:|---:|---:|---:|
| 10 | 0.01 | 0 | 51.663% | 24.879% | 55.093% |
| 10 | 0.01 | 0.2 | 0.082% | 0.020% | 79.952% |
| 10 | 0.05 | 0 | 91.781% | 2.354% | 97.619% |
| 10 | 0.05 | 0.2 | 5.629% | 0.005% | 99.968% |
| 13 | 0.01 | 0 | 60.034% | 60.031% | 0.005% |
| 13 | 0.01 | 0.2 | 0.187% | 0.187% | 0.005% |
| 13 | 0.05 | 0 | 94.247% | 91.993% | 2.455% |
| 13 | 0.05 | 0.2 | 10.451% | 10.197% | 2.751% |

The fourth column counts any flagged question, even when a different question makes the suite INCONCLUSIVE. Both verdicts block by default. At 1% failure probability and 0.2 tolerance, increasing attempts from 10 to 13 reduces incomplete suites from 79.952% to 0.005%. At **5%** failure probability, 13 attempts and the same tolerance still block **12.948%** of unchanged suites (10.197% REGRESSION plus 2.751% INCONCLUSIVE). That is roughly one in eight. Measure your own failure rate and test the policy on unchanged runs before requiring it. Increasing the failure tolerance alone cannot supply missing measurements.

### A noisier question

`node calibrate.js --baseline 0.3333333333333333 --candidate 0.05 --questions 8 --repeats 3,5,10,20 --tolerance 0.5`

| Repeats per side | Unchanged, one question | Unchanged, any of 8 | Detection, one changed question |
|---:|---:|---:|---:|
| 3 | 9.328% | 54.313% | 22.730% |
| 5 | 4.390% | 30.170% | 17.170% |
| 10 | 0.379% | 2.994% | 5.230% |
| 20 | 0.016% | 0.128% | 1.915% |

Here the drop from one third to 5% is smaller than the allowed 0.5. More repeats reduce both false alarms and detection. Lower the tolerance if this loss matters. The CLI accepts 1–100 repeats per side and optional `--min-value` and `--max-value`. With bounds, an unchanged system that violates an absolute requirement can legitimately trigger an alarm.

## Convert regrag exception evaluations

To compare two local reports, run

    node regrag.js baseline.json linking-on.json
    node regrag.js current.json linking-off.json
    node index.js baseline.json current.json examples/exception-policy.json

For multiple runs pass one complete report per repetition, for example

    node regrag.js repeated.json run1.json run2.json run3.json

The converter expects regrag eval exception reports with a corpus_sha256, distinct utc values and matching case sets within each series. It refuses to overwrite an existing file. For completed questions every expected_exceptions entry must have boolean retrieved and cited flags. exception_retrieved and exception_cited equal 1 only when all expected exceptions meet that criterion. The answered metric is 0 when regrag returns insufficient_evidence or review_required, because the reader received no answer. Losing an answer is therefore a REGRESSION. A timeout stays TIMEOUT and errors or other statuses become INCONCLUSIVE. Reports converted before the answered metric existed must be converted again. Other regrag suites need a separate mapping. Verify identical question meanings, expected exceptions and scoring protocols across configurations.

## Other evaluators

Use the [generic input example](examples/baseline.json) and [policy](examples/policy.json). UTF-8 JSON with or without a BOM is accepted. Use the same suite identifier for the same dataset and protocol. IDs and metric names must start with an ASCII letter or digit and use at most 80 letters, digits, underscores, dots or hyphens. Duplicate IDs are rejected.

PASS means the evaluator completed and supplied finite numeric measurements. A policy maps metric names to a direction (higher or lower), a nonnegative tolerance and optional minRepeats (default 1). Only listed metrics are checked and at least one is required. AGENT_FAIL and TIMEOUT are reserved for status tolerances. With relative set to true, a tolerance of 0.2 permits a change of 20% of the absolute baseline mean. A zero baseline permits no adverse relative change.

| Verdict | Exit | Meaning |
|---|---|---|
| PASS | 0 | Within tolerance, including a repaired AGENT_FAIL with valid candidate measurements |
| REGRESSION | 1 | Absolute bound violation, excess metric loss or an increase in AGENT_FAIL above its tolerance |
| INCONCLUSIVE | 2 | Missing group, unequal counts, insufficient measurements, missing metric, excess TIMEOUT, SETUP_FAIL, INCONCLUSIVE or all attempts failed on both sides |
| INVALID | 2 | Invalid JSON, schema, policy, duplicate ID, empty baseline or mismatched suite or grouping |

An incomplete group takes precedence over regressions in the verdict. Findings from other groups remain visible. Metrics use only successful attempts on each side. With minRepeats 3, a baseline of two hits and one AGENT_FAIL against three misses is INCONCLUSIVE. A partial baseline below the minimum cannot establish quality. Candidate bounds still apply and violations remain visible in the regression count. Only a baseline consisting entirely of AGENT_FAIL can pass as a repair when the candidate meets all requirements. The summary explicitly notes that quality could not be compared. Refresh that baseline before relying on relative checks. If new failures exceed the tolerance, the group is a REGRESSION even when too few measurements remain. Setting fail-on-regression to false changes only the REGRESSION exit code to 0.

## License

[MIT](LICENSE)
