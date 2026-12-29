'use strict';
const fs = require('node:fs');
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const label = v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(v);
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function index(run) {
  check(object(run) && label(run.suite) && Array.isArray(run.cases), 'Invalid suite or cases');
  const map = new Map();
  for (const row of run.cases) {
    check(object(row) && label(row.id), 'Invalid trial ID');
    check(!map.has(row.id), 'Duplicate trial ID');
    check(['PASS','AGENT_FAIL','TIMEOUT','SETUP_FAIL','INCONCLUSIVE'].includes(row.status), 'Invalid status');
    if (row.metrics !== undefined) {
      check(object(row.metrics) && Object.values(row.metrics).every(Number.isFinite), 'Invalid numeric metrics');
    }
    map.set(row.id, row);
  }
  return map;
}
function group(trials, grouping) {
  const groups = new Map();
  for (const [id,row] of trials) {
    const key = grouping === 'trial' ? id : id.replace(/-r[0-9]+$/, '');
    if (!groups.has(key)) groups.set(key, []);
    const rows = groups.get(key);
    check(!rows.length || (key !== id && rows[0].id !== key), 'Mixed plain and repeated IDs');
    rows.push(row);
  }
  return groups;
}
function mean(rows, key) {
  const values = rows.map(row => row.metrics?.[key]);
  if (!values.every(Number.isFinite)) return null;
  // Canonical addition order keeps permutations equivalent for continuous metrics too.
  values.sort((a,b) => a-b);
  const average = values.reduce((sum,v) => sum + v, 0) / values.length;
  check(Number.isFinite(average), 'Numeric overflow');
  return {
    value: average,
    display: values.every(v => v === 0 || v === 1)
      ? values.filter(Boolean).length + '/' + values.length : String(average)
  };
}
function compare(base, current, policy) {
  const grouping = base.grouping ?? 'question';
  const nextGrouping = current.grouping ?? 'question';
  check([grouping,nextGrouping].every(g => ['question','trial'].includes(g)), 'Invalid grouping');
  check(grouping === nextGrouping, 'Mismatched grouping: baseline '+grouping+', current '+nextGrouping);
  const before = group(index(base),grouping), after = group(index(current),grouping);
  check(before.size, 'Empty baseline');
  check(base.suite === current.suite, 'Mismatched suite: baseline '+base.suite+', current '+current.suite);
  check(object(policy) && Object.keys(policy).length, 'Empty policy');
  // AGENT_FAIL is reserved: it limits the share of failed attempts, not a metric.
  const {AGENT_FAIL: failRule = {tolerance:0}, TIMEOUT: timeoutRule = {tolerance:0}, ...metricRules} = policy;
  for (const [status,rule] of [['AGENT_FAIL',failRule],['TIMEOUT',timeoutRule]]) {
    check(object(rule) && Object.keys(rule).every(k => k === 'tolerance')
      && Number.isFinite(rule.tolerance) && rule.tolerance >= 0 && rule.tolerance <= 1, 'Invalid '+status+' policy');
  }
  const rules = Object.entries(metricRules);
  check(rules.length, 'Policy lists no metrics');
  for (const [name,r] of rules) {
    check(label(name) && object(r) && ['higher','lower'].includes(r.direction)
      && Object.keys(r).every(k => ['direction','tolerance','relative','minRepeats','minValue','maxValue'].includes(k))
      && (r.minValue === undefined || Number.isFinite(r.minValue))
      && (r.maxValue === undefined || Number.isFinite(r.maxValue))
      && (r.minValue === undefined || r.maxValue === undefined || r.minValue <= r.maxValue)
      && (r.minRepeats === undefined || (Number.isSafeInteger(r.minRepeats) && r.minRepeats > 0))
      && Number.isFinite(r.tolerance) && r.tolerance >= 0
      && (r.relative === undefined || typeof r.relative === 'boolean'), 'Invalid metric policy');
  }
  const findings = [], bad = new Set(), gaps = new Set();
  const notes = [];
  if (grouping === 'question' && [base,current].some(run => run.cases.some(row => /-r[0-9]+$/.test(row.id)))) {
    notes.push('Grouped IDs by stripping -rN. For distinct questions set `"grouping":"trial"` in both reports.');
  }
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id);
    function flag(set, reason) {
      set.add(id);
      findings.push([id, set === bad ? 'REGRESSION' : 'INCONCLUSIVE', reason]);
    }
    if (!a || !b) {
      flag(gaps, a ? 'Missing candidate' : 'Missing baseline');
      continue;
    }
    if (a.length !== b.length) {
      flag(gaps, 'Unequal repeat counts '+a.length+' → '+b.length);
      continue;
    }
    const timeouts = [a,b].map(rows => rows.filter(row => row.status === 'TIMEOUT').length);
    const invalid = [...a,...b].filter(row => ['SETUP_FAIL','INCONCLUSIVE'].includes(row.status)
      || (row.status === 'TIMEOUT' && Math.max(...timeouts)/a.length > timeoutRule.tolerance));
    if (invalid.length) {
      flag(gaps, [...new Set(invalid.map(row => row.status))].join(', '));
      continue;
    }
    const left = a.filter(row => row.status === 'PASS');
    const right = b.filter(row => row.status === 'PASS');
    if (timeouts.some(Boolean)) notes.push(id+' TIMEOUT '+timeouts[0]+'/'+a.length+' → '+timeouts[1]+'/'+b.length+' within tolerance.');
    const failures = [a,b].map(rows => rows.filter(row => row.status === 'AGENT_FAIL').length);
    const extraFailures = (failures[1]-failures[0]) / a.length;
    const failing = extraFailures > failRule.tolerance + 4 * Number.EPSILON;
    if (failing) {
      flag(bad, 'AGENT_FAIL '+failures[0]+'/'+a.length+' → '+failures[1]+'/'+b.length);
    }
    if (!right.length && !left.length) {
      flag(gaps, 'All trials failed on both sides');
      continue;
    }
    const repaired = failures[0] === a.length;
    if (repaired && right.length) notes.push(id+' baseline has no measurements (all AGENT_FAIL). Skipped comparison. Refresh the baseline.');
    for (const [key,rule] of rules) {
      // Failed attempts carry no measurement, so they cannot satisfy minRepeats.
      const min = rule.minRepeats ?? 1;
      if (right.length < min) {
        // An excess of failures already explains the shortage and stays a REGRESSION.
        if (!failing) flag(gaps, key+' needs '+min+' measurements, candidate has '+right.length);
        continue;
      }
      if (left.length < min && !repaired) {
        flag(gaps, key+' needs '+min+' measurements, baseline has '+left.length);
      }
      const old = left.length >= min && mean(left,key);
      const next = mean(right,key);
      // Candidate limits also apply when a repaired baseline has too few measurements.
      if (next !== null) {
        for (const bound of ['minValue','maxValue']) {
          const threshold = rule[bound];
          if (threshold === undefined) continue;
          const violates = value => {
            const margin = 4 * Number.EPSILON * Math.max(Math.abs(value),Math.abs(threshold));
            const excess = bound === 'minValue' ? threshold-value : value-threshold;
            return excess > margin;
          };
          if (violates(next.value)) {
            const note = old && violates(old.value)
              ? ' (baseline also violated this limit at '+old.display+')' : '';
            flag(bad, key+' '+next.display+' violates '+bound+' '+threshold+note);
          }
        }
      }
      if (old === null || next === null) {
        flag(gaps, key+' missing');
        continue;
      }
      if (!old) continue;
      const x = old.value, y = next.value;
      const limit = rule.tolerance * (rule.relative ? Math.abs(x) : 1);
      const loss = rule.direction === 'higher' ? x-y : y-x;
      check(Number.isFinite(limit) && Number.isFinite(loss), 'Numeric overflow');
      const epsilon = 4 * Number.EPSILON * Math.max(Math.abs(x),Math.abs(y),limit);
      if (loss > limit + epsilon) flag(bad, key+' '+old.display+' → '+next.display);
    }
  }
  return {verdict: gaps.size ? 'INCONCLUSIVE' : bad.size ? 'REGRESSION' : 'PASS',
    regressions: bad.size, incomplete: gaps.size, trials: before.size, findings, notes};
}
function render(r) {
  const lines = ['## Repeat-Aware Eval Gate · '+r.verdict, '',
    'Baseline groups **'+r.trials+'** · Regressed **'+r.regressions+'** · Incomplete **'+r.incomplete+'**',''];
  if (r.findings.length) {
    lines.push('| Group | Verdict | Detail |','|---|---|---|');
    for (const row of r.findings.slice(0,100)) lines.push('| '+row.join(' | ')+' |');
    if (r.findings.length > 100) lines.push('', 'Showing first 100 of '+r.findings.length+' findings.');
  }
  if (r.notes?.length) {
    lines.push('', '### Notes', ...r.notes.slice(0,100).map(note => '- '+note));
    if (r.notes.length > 100) lines.push('Showing first 100 of '+r.notes.length+' notes.');
  }
  return lines.join('\n')+'\n';
}
function main() {
  const env = process.env;
  const fail = env['INPUT_FAIL-ON-REGRESSION'] ?? 'true';
  let r, summary;
  try {
    check(['true','false'].includes(fail),'Invalid fail-on-regression');
    const paths = process.argv.length > 2 ? process.argv.slice(2) :
      [env.INPUT_BASELINE,env.INPUT_CURRENT,env.INPUT_POLICY];
    check(paths.length === 3 && paths.every(Boolean),'Expected baseline, current and policy paths');
    const data = paths.map(require('./json').readJson);
    r = compare(...data);
    summary = render(r);
  } catch (e) {
    r = {verdict:'INVALID', regressions:0, incomplete:0};
    summary = '## Repeat-Aware Eval Gate · INVALID\n\n'+e.message+'\n';
  }
  console.log(summary);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY,summary);
  if (env.GITHUB_OUTPUT) for (const k of ['verdict','regressions','incomplete'])
    fs.appendFileSync(env.GITHUB_OUTPUT,k+'='+r[k]+'\n');
  process.exitCode = r.verdict === 'PASS' ? 0 : r.verdict === 'REGRESSION' ? Number(fail === 'true') : 2;
}
if (require.main === module) main();
module.exports = {compare,render};
