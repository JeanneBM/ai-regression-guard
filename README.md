# AI Regression Guard

Catch a lost citation even when overall citation coverage improves. Compare two saved evaluation reports by trial ID, offline, with Node.js 24 and no dependencies.

## Try it

Run from the extracted project root.

    node --test
    node index.js examples/baseline.json examples/candidate.json examples/policy.json

The synthetic example intentionally exits 1. Citation coverage rises from 1/3 to 2/3 but X01-r1 loses its citation while retrieval still succeeds. Use baseline.json for both inputs to see PASS.

## GitHub Actions

Copy this directory into .github/actions/ai-regression-guard in a consumer repository. After checkout and evaluation, add this step.

```yaml
- name: Compare AI trials
  id: guard
  uses: ./.github/actions/ai-regression-guard
  with:
    baseline: eval/baseline.json
    current: eval/current.json
    policy: eval/policy.json
    fail-on-regression: 'true'
```

The action writes the job summary and outputs verdict, regressions and incomplete. Counts refer to distinct trial IDs and can overlap. The summary shows at most 100 findings. No API calls or PR comments. Configure a required check to enforce a merge gate. Use a trusted copy of the action, policy and baseline from the base revision for enforcement. The local example assumes trusted inputs. Keep secrets out of trial IDs and metric names because they appear in logs.

## Input contract

See examples/ for complete JSON files. Export your evaluator results into this format first. The action does not score raw answers. Use an identical suite identifier for the same dataset and scoring protocol. Give each repetition a unique stable ID, for example X01-r2. Labels use 1–80 ASCII letters, digits, underscores, dots or hyphens and start with a letter or digit.

PASS means the evaluation completed with usable measurements. Each policy metric must be a finite JSON number on both sides. Use 1 and 0 for binary criteria. Higher means a decrease is adverse, lower means an increase is adverse. Tolerance is absolute unless relative is true, in which case 0.2 allows 20% of the absolute baseline value. A zero baseline allows no adverse relative change. Only listed metrics are compared. Thresholds apply per trial, with a small rounding allowance. Use paired stable repetitions for noisy models. This is a deterministic check, not a significance test.

| Verdict | Exit | Condition |
|---|---|---|
| PASS | 0 | All paired trials within tolerance |
| REGRESSION | 1 | Metric loss exceeds tolerance or PASS becomes AGENT_FAIL |
| INCONCLUSIVE | 2 | Missing or extra trial, missing metric, non-PASS baseline, SETUP_FAIL, TIMEOUT or INCONCLUSIVE |
| INVALID | 2 | Invalid JSON, invalid policy, duplicate ID, empty baseline or different suite |

Incomplete comparisons take priority while preserving regression findings. Setting fail-on-regression to false changes only the REGRESSION exit code to 0. An empty candidate against a valid baseline counts as missing trials.

## Development

The bundled workflow runs the tests and exercises the local action in reporting mode. Before a public release, verify the workflow on GitHub, choose a license and confirm Marketplace name availability.
