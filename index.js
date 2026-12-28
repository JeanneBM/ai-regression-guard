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
  check(['question','trial'].includes(grouping) && grouping === (current.grouping ?? 'question'), 'Invalid or mismatched grouping');
  const before = group(index(base),grouping), after = group(index(current),grouping);
  check(before.size && base.suite === current.suite, 'Empty baseline or mismatched suite');
  check(object(policy) && Object.keys(policy).length, 'Empty policy');
  const rules = Object.entries(policy);
  for (const [name,r] of rules) {
    check(label(name) && object(r) && ['higher','lower'].includes(r.direction)
      && Object.keys(r).every(k => ['direction','tolerance','relative','minRepeats'].includes(k))
      && (r.minRepeats === undefined || (Number.isSafeInteger(r.minRepeats) && r.minRepeats > 0))
      && Number.isFinite(r.tolerance) && r.tolerance >= 0
      && (r.relative === undefined || typeof r.relative === 'boolean'), 'Invalid metric policy');
  }
  const findings = [], bad = new Set(), gaps = new Set();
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
    const invalid = [...a,...b].filter(row => !['PASS','AGENT_FAIL'].includes(row.status));
    if (invalid.length) {
      flag(gaps, [...new Set(invalid.map(row => row.status))].join(', '));
      continue;
    }
    const left = a.filter(row => row.status === 'PASS');
    const right = b.filter(row => row.status === 'PASS');
    if (right.length < left.length) {
      flag(bad, 'AGENT_FAIL '+(a.length-left.length)+'/'+a.length+' → '+(b.length-right.length)+'/'+b.length);
    }
    if (!right.length && !left.length) flag(gaps, 'All trials failed on both sides');
    for (const [key,rule] of rules) {
      if (a.length < (rule.minRepeats ?? 1)) {
        flag(gaps, key+' needs '+rule.minRepeats+' trials');
        continue;
      }
      const old = left.length && mean(left,key);
      const next = right.length && mean(right,key);
      if (old === null || next === null) {
        flag(gaps, key+' missing');
        continue;
      }
      if (!old || !next) continue;
      const x = old.value, y = next.value;
      const limit = rule.tolerance * (rule.relative ? Math.abs(x) : 1);
      const loss = rule.direction === 'higher' ? x-y : y-x;
      check(Number.isFinite(limit) && Number.isFinite(loss), 'Numeric overflow');
      const epsilon = 4 * Number.EPSILON * Math.max(Math.abs(x),Math.abs(y),limit);
      if (loss > limit + epsilon) flag(bad, key+' '+old.display+' → '+next.display);
    }
  }
  return {verdict: gaps.size ? 'INCONCLUSIVE' : bad.size ? 'REGRESSION' : 'PASS',
    regressions: bad.size, incomplete: gaps.size, trials: before.size, findings};
}
function render(r) {
  const lines = ['## AI Regression Guard · '+r.verdict, '',
    'Baseline groups **'+r.trials+'** · Regressed **'+r.regressions+'** · Incomplete **'+r.incomplete+'**',''];
  if (r.findings.length) {
    lines.push('| Group | Verdict | Detail |','|---|---|---|');
    for (const row of r.findings.slice(0,100)) lines.push('| '+row.join(' | ')+' |');
    if (r.findings.length > 100) lines.push('', 'Showing first 100 of '+r.findings.length+' findings.');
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
    summary = '## AI Regression Guard · INVALID\n\n'+e.message+'\n';
  }
  console.log(summary);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY,summary);
  if (env.GITHUB_OUTPUT) for (const k of ['verdict','regressions','incomplete'])
    fs.appendFileSync(env.GITHUB_OUTPUT,k+'='+r[k]+'\n');
  process.exitCode = r.verdict === 'PASS' ? 0 : r.verdict === 'REGRESSION' ? Number(fail === 'true') : 2;
}
if (require.main === module) main();
module.exports = {compare,render};
