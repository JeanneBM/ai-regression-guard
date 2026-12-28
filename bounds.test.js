'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compare} = require('./index');
const {calibrate,table} = require('./calibrate');
const fs = require('node:fs');
const path = require('node:path');
function report(values) {
  return {suite:'evaluation',cases:values.map((v,i)=>({
    id:'Q-r'+(i+1),status:v===null?'AGENT_FAIL':'PASS',metrics:{score:v??0}
  }))};
}
const check = (a,b,extra) => compare(report(a),report(b),{
  score:{direction:'higher',tolerance:0.5,...extra}
});
test('absolute floor applies even after a repair',()=>{
  const base=[1,1,null], current=[0,0,0];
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
  const readme=fs.readFileSync(path.join(__dirname,'README.md'),'utf8');
  for (const args of [[],['--min-value','0.7'],['--baseline','0.3333333333333333','--candidate','0.05']])
    assert.ok(readme.includes(table(args)));
});
