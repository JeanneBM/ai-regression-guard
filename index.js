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
function compare(base, current, policy) {
  const before = index(base), after = index(current);
  check(before.size && base.suite === current.suite, 'Empty baseline or mismatched suite');
  check(object(policy) && Object.keys(policy).length, 'Empty policy');
  const rules = Object.entries(policy);
  for (const [name,r] of rules) {
    check(label(name) && object(r) && ['higher','lower'].includes(r.direction)
      && Object.keys(r).every(k => ['direction','tolerance','relative'].includes(k))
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
    if (a.status !== 'PASS' || b.status !== 'PASS') {
      flag(a.status === 'PASS' && b.status === 'AGENT_FAIL' ? bad : gaps, a.status+' → '+b.status);
      continue;
    }
    for (const [key,rule] of rules) {
      const x = a.metrics?.[key], y = b.metrics?.[key];
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        flag(gaps, key+' missing');
        continue;
      }
      const limit = rule.tolerance * (rule.relative ? Math.abs(x) : 1);
      const loss = rule.direction === 'higher' ? x-y : y-x;
      check(Number.isFinite(limit) && Number.isFinite(loss), 'Numeric overflow');
      const epsilon = 4 * Number.EPSILON * Math.max(Math.abs(x),Math.abs(y),limit);
      if (loss > limit + epsilon) flag(bad, key+' '+x+' → '+y);
    }
  }
  return {verdict: gaps.size ? 'INCONCLUSIVE' : bad.size ? 'REGRESSION' : 'PASS',
    regressions: bad.size, incomplete: gaps.size, trials: before.size, findings};
}
function render(r) {
  const lines = ['## AI Regression Guard · '+r.verdict, '',
    'Baseline trials **'+r.trials+'** · Regressed **'+r.regressions+'** · Incomplete **'+r.incomplete+'**',''];
  if (r.findings.length) {
    lines.push('| Trial | Verdict | Detail |','|---|---|---|');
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
    const data = paths.map((path,i) => {
      try { return JSON.parse(fs.readFileSync(path,'utf8')); }
      catch { throw new Error('Cannot read JSON input '+(i+1)); }
    });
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
