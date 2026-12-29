'use strict';
const {parseArgs} = require('node:util');
const {compare} = require('./index');

// Build the binomial mass by adding one independent Bernoulli trial at a time.
function mass(n,p) {
  const weights = [1];
  for (let i=1; i<=n; i++) {
    for (let k=i; k>0; k--) weights[k] = (weights[k] ?? 0)*(1-p) + weights[k-1]*p;
    weights[0] *= 1-p;
  }
  return weights;
}

function calibrate({n, baseline, candidate, questions, rule}) {
  if (!Number.isInteger(n) || n<1 || n>100) throw new Error('Use 1 to 100 repeats');
  if (!Number.isSafeInteger(questions) || questions<1) throw new Error('Invalid question count');
  if (![baseline,candidate].every(p => Number.isFinite(p) && p>=0 && p<=1))
    throw new Error('Probabilities must be in [0,1]');
  const reports = Array.from({length:n+1},(_,hits)=>({
    suite:'binary', cases:Array.from({length:n},(_,i)=>({
      id:'Q-r'+(i+1),status:'PASS',metrics:{hit:Number(i<hits)}
    }))
  }));
  const base = mass(n,baseline), changed = mass(n,candidate);
  let unchangedAlarm=0, detection=0;
  for (const [i,a] of reports.entries()) {
    for (const [j,b] of reports.entries()) {
      const {verdict} = compare(a,b,{hit:rule});
      if (verdict === 'INCONCLUSIVE') throw new Error('Insufficient repeats for this rule');
      if (verdict === 'REGRESSION') {
        unchangedAlarm += base[i]*base[j];
        detection += base[i]*changed[j];
      }
    }
  }
  unchangedAlarm = Math.min(1,unchangedAlarm);
  const suiteAlarm = -Math.expm1(questions*Math.log1p(-unchangedAlarm));
  return {unchangedAlarm,suiteAlarm,detection:Math.min(1,detection)};
}

function table(args) {
  const defaults = {baseline:'0.9',candidate:'0.4',questions:'8',
    repeats:'3,5,10,20',tolerance:'0.5'};
  const options = Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,{type:'string',default:v}]));
  options['min-value'] = options['max-value'] = {type:'string'};
  const {values:v} = parseArgs({args,options});
  const number = value => {
    if (!value.trim() || !Number.isFinite(Number(value))) throw new Error('Expected a finite number');
    return Number(value);
  };
  const baseline=number(v.baseline), candidate=number(v.candidate), questions=number(v.questions);
  const rule = {direction:'higher', tolerance:number(v.tolerance)};
  if (v['min-value'] !== undefined) rule.minValue=number(v['min-value']);
  if (v['max-value'] !== undefined) rule.maxValue=number(v['max-value']);
  const percent = p => p > 0 && p < 0.000005 ? '&lt;0.001%' : (100*p).toFixed(3)+'%';
  const lines = [
    '| Repeats per side | Unchanged, one question | Unchanged, any of '+questions+' | Detection, one changed question |',
    '|---:|---:|---:|---:|'
  ];
  for (const n of v.repeats.split(',').map(number)) {
    const {unchangedAlarm,suiteAlarm,detection}=calibrate({n,baseline,candidate,questions,rule});
    lines.push('| '+[n,percent(unchangedAlarm),percent(suiteAlarm),percent(detection)].join(' | ')+' |');
  }
  return lines.join('\n');
}
if (require.main === module) {
  try { console.log(table(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode=2; }
}
module.exports={calibrate,table,mass};
