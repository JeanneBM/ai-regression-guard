'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compare} = require('./index');
const {calibrate,table} = require('./calibrate');
const fs = require('node:fs');
const path = require('node:path');
// Git can check out CRLF on Windows while table() emits LF.
function readText(file) {
  return fs.readFileSync(path.join(__dirname,file),'utf8').replace(/\r\n/g,'\n');
}
function report(values) {
  return {suite:'evaluation',cases:values.map((v,i)=>({
    id:'Q-r'+(i+1),status:v===null?'AGENT_FAIL':'PASS',metrics:{score:v??0}
  }))};
}
const check = (a,b,extra) => compare(report(a),report(b),{
  score:{direction:'higher',tolerance:0.5,...extra}
});
test('absolute floor applies even after a repair',()=>{
  const base=[null,null,null], current=[0,0,0];
  assert.equal(check(base,current,{minRepeats:3}).verdict,'PASS');
  const r=check(base,current,{minRepeats:3,minValue:0.7});
  assert.equal(r.verdict,'REGRESSION');
  assert.match(r.findings[0][2],/minValue 0.7/);
  assert.equal(check(base,[1,1,1],{minRepeats:3,minValue:0.7}).verdict,'PASS');
});
test('mean bounds are inclusive and independent of relative change',()=>{
  const rule={direction:'lower',relative:true,maxValue:0.3,minValue:0.3};
  assert.equal(check([1,1],[0.2,0.4],rule).verdict,'PASS');
  assert.equal(check([1],[0.31],rule).verdict,'REGRESSION');
  assert.equal(check([1],[0.29],rule).verdict,'REGRESSION');
});
test('incomplete measurements stay inconclusive',()=>{
  assert.equal(check([1,null],[0,null],{minRepeats:2,minValue:1}).verdict,'INCONCLUSIVE');
});
test('multiple reasons count once',()=>{
  const r=check([1],[0],{minValue:1});
  assert.equal(r.regressions,1);
  assert.equal(r.findings.length,2);
});
test('invalid bounds rejected',()=>{
  for (const rule of [{minValue:null},{maxValue:'1'},{minValue:Infinity},{minValue:1,maxValue:0}])
    assert.throws(()=>check([1],[1],rule),/Invalid metric policy/);
});
test('one trial has closed-form alarm and power',()=>{
  const options={n:1,baseline:0.5,candidate:0,questions:2,rule:{direction:'higher',tolerance:0}};
  const r=calibrate(options);
  assert.equal(r.unchangedAlarm,0.25);
  assert.equal(r.detection,0.5);
  assert.ok(Math.abs(r.suiteAlarm-0.4375)<1e-14);
  assert.equal(calibrate({...options,rule:{...options.rule,minValue:1}}).detection,1);
});
test('invalid calibration settings rejected',()=>{
  for (const args of [['--repeats','0'],['--questions','1.5'],['--baseline','2'],['--candidate','-0.1'],['--tolerance','bad']])
    assert.throws(()=>table(args));
});
test('published calibration tables match the engine',()=>{
  const readme=readText('README.md');
  for (const args of [[],['--min-value','0.7'],['--baseline','0.3333333333333333','--candidate','0.05']])
    assert.ok(readme.includes(table(args)));
});
test('unchanged violations retain the verdict and identify the baseline',()=>{
  const values=[1,1,0];
  const r=check(values,values,{minValue:0.7});
  assert.equal(r.verdict,'REGRESSION');
  assert.equal(r.regressions,1);
  assert.match(require('./index').render(r),/baseline also violated this limit at 2\/3/);
  const cost=check([4],[3],{direction:'lower',maxValue:2});
  assert.match(cost.findings[0][2],/baseline also violated this limit at 4/);
});
test('no prior violation claim for compliant, opposite or undersampled baseline',()=>{
  for (const before of [[0.6,0.6],[1,1],[0,null]]) {
    const r=check(before,[0,0],{minValue:0.6,maxValue:0.9,minRepeats:2});
    assert.equal(r.verdict,before.includes(null)?'INCONCLUSIVE':'REGRESSION');
    assert.equal(r.regressions,1);
    assert.doesNotMatch(JSON.stringify(r.findings),/baseline also/);
  }
});
test('example citation floor matches documentation and calibration',()=>{
  const rule=require('./examples/bounded-policy.json').exception_cited;
  const hits=(n,k)=>Array.from({length:n},(_,i)=>Number(i<k));
  assert.equal(check(hits(9,9),hits(9,9),rule).verdict,'INCONCLUSIVE');
  assert.equal(check(hits(10,10),hits(10,6),rule).verdict,'PASS');
  assert.equal(check(hits(10,10),hits(10,5),rule).verdict,'REGRESSION');
  const readme=readText('README.md');
  assert.ok(readme.includes(readText('examples/bounded-policy.json').trim()));
  assert.ok(readme.includes(table(['--min-value',String(rule.minValue),'--repeats',rule.minRepeats+',20'])));
});
