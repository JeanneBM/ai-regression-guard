'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compare} = require('./index');
const {convert} = require('./regrag');
const {readJson} = require('./json');
function run(numbers) {
  return {suite:'demo',cases:numbers.map((n,i)=>({
    id:'X07-r'+(i+1), ...(typeof n==='number'?{status:'PASS',metrics:{hit:n}}:{status:n})
  }))};
}
const verdict = (a,b,tolerance=0,minRepeats=1) => compare(run(a),run(b),{
  hit:{direction:'higher',tolerance,minRepeats}
}).verdict;
test('all permutations of binary triples follow their rates',()=>{
  const triples = Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,(i>>2)&1]);
  for (const a of triples) for (const b of triples)
    assert.equal(verdict(a,b),a.filter(Boolean).length>b.filter(Boolean).length?'REGRESSION':'PASS');
});
test('one miss allowed, two trigger',()=>{
  assert.equal(verdict([1,1,1],[0,1,1],0.5,3),'PASS');
  assert.equal(verdict([1,1,1],[0,0,1],0.5,3),'REGRESSION');
});
test('undersampled or unmatched',()=>{
  assert.equal(verdict([1],[0],0.5,3),'INCONCLUSIVE');
  assert.equal(verdict([1,0],[1]),'INCONCLUSIVE');
  assert.equal(verdict([1,'TIMEOUT'],[1,1]),'INCONCLUSIVE');
});
test('repair and repeated failures',()=>{
  assert.equal(verdict(['AGENT_FAIL'],[1]),'PASS');
  assert.equal(verdict(['AGENT_FAIL'],['AGENT_FAIL']),'INCONCLUSIVE');
  assert.equal(verdict(['AGENT_FAIL',1],[1,'AGENT_FAIL']),'PASS');
  assert.equal(verdict([1,1],[1,'AGENT_FAIL']),'REGRESSION');
});
const withFail = (a,b,tolerance,minRepeats=1) => compare(run(a),run(b),{
  AGENT_FAIL:{tolerance}, hit:{direction:'higher',tolerance:0.5,minRepeats}
});
const F='AGENT_FAIL';
test('minRepeats counts measurements, not failed attempts',()=>{
  assert.equal(verdict([F,F,1],[F,F,0],0.5,3),'INCONCLUSIVE');
  assert.equal(verdict([F,F,1],[F,F,1],0.5,3),'INCONCLUSIVE');
  // Repairs pass even when the baseline had too few measurements to compare.
  assert.equal(verdict([F,F,F],[1,1,1],0.5,3),'PASS');
  assert.equal(verdict([F,F,1],[1,1,1],0.5,3),'PASS');
  // A partial repair still lacks candidate evidence.
  assert.equal(verdict([F,F,1],[F,1,1],0.5,3),'INCONCLUSIVE');
  // New failures stay a regression instead of being masked by the shortage.
  assert.equal(verdict([1,1,1],[F,1,1],0.5,3),'REGRESSION');
  assert.equal(verdict([1,1,1],[F,F,F],0.5,3),'REGRESSION');
});
test('AGENT_FAIL tolerance limits the share of new failures',()=>{
  assert.equal(withFail([1,1,1],[F,1,1],0).verdict,'REGRESSION');
  assert.equal(withFail([1,1,1],[F,1,1],0.34).verdict,'PASS');
  assert.equal(withFail([1,1,1],[F,F,1],0.34).verdict,'REGRESSION');
  assert.equal(withFail([1,1,1,1,1],[F,1,1,1,1],0.2,3).verdict,'PASS');
  // Tolerated failures never hide a metric loss or a missing measurement.
  assert.equal(withFail([1,1,1],[F,0,0],0.34).verdict,'REGRESSION');
  assert.equal(withFail([1,1,1],[F,F,F],1).verdict,'INCONCLUSIVE');
  assert.equal(withFail([1,1,1],[F,1,1],0.34,3).verdict,'INCONCLUSIVE');
});
test('AGENT_FAIL policy is validated',()=>{
  const hit={direction:'higher',tolerance:0};
  for (const rule of [null,{},{tolerance:-1},{tolerance:2},{tolerance:0,direction:'lower'}])
    assert.throws(()=>compare(run([1]),run([1]),{hit,AGENT_FAIL:rule}),/AGENT_FAIL/);
  assert.throws(()=>compare(run([1]),run([1]),{AGENT_FAIL:{tolerance:0}}),/no metrics/);
});
test('mismatches name both sides',()=>{
  const policy={hit:{direction:'higher',tolerance:0}};
  assert.throws(()=>compare({suite:'demo',cases:[]},run([1]),policy),/^Error: Empty baseline$/);
  assert.throws(()=>compare(run([1]),{...run([1]),suite:'other'},policy),/baseline demo, current other/);
  assert.throws(()=>compare(run([1]),{...run([1]),grouping:'trial'},policy),/baseline question, current trial/);
  assert.throws(()=>compare({...run([1]),grouping:'x'},run([1]),policy),/Invalid grouping/);
});
test('paired mode stays available',()=>{
  const a=run([1,0]), b=run([0,1]);
  a.grouping=b.grouping='trial';
  assert.equal(compare(a,b,{hit:{direction:'higher',tolerance:0}}).verdict,'REGRESSION');
});
test('Windows BOM and malformed JSON',t=>{
  const fs=require('node:fs'), path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'json-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'report.json');
  fs.writeFileSync(file,'\uFEFF{"ok":true}');
  assert.ok(readJson(file).ok);
  fs.writeFileSync(file,'{"x":}');
  assert.throws(()=>readJson(file),/report.json.*Unexpected token/i);
});
const sample = {utc:'a',corpus_sha256:'a'.repeat(64),cases:[{id:'X01',status:'answered',
  expected_exceptions:[{retrieved:true,cited:false},{retrieved:true,cited:true}]}]};
test('convert all-required evidence and repeats',()=>{
  const rows=convert([sample,{...sample,utc:'b'}]).cases;
  assert.equal(rows[1].id,'X01-r2');
  assert.deepEqual(rows[0].metrics,{answered:1,exception_retrieved:1,exception_cited:0});
  assert.throws(()=>convert([sample,sample]));
  assert.throws(()=>convert([{...sample,cases:[{id:'X01',status:'answered'}]}]));
});
test('a refusal on an answerable question is a regression, an error is not',()=>{
  const policy=require('./examples/exception-policy.json');
  for (const status of ['insufficient_evidence','review_required']) {
    const refused=structuredClone(sample);
    refused.cases[0].status=status;
    refused.cases[0].expected_exceptions.forEach(e=>{e.cited=false});
    const r=compare(convert([sample]),convert([refused]),policy);
    assert.equal(r.verdict,'REGRESSION');
    assert.equal(r.findings[0][2],'answered 1/1 → 0/1');
  }
  const broken={...sample,cases:[{id:'X01',check:'error'}]};
  assert.equal(compare(convert([sample]),convert([broken]),policy).verdict,'INCONCLUSIVE');
});
test('synthetic end-to-end conversion detects a citation loss',()=>{
  const base = structuredClone(sample);
  base.cases[0].expected_exceptions[0].cited=true;
  const r=compare(convert([base]),convert([sample]),require('./examples/exception-policy.json'));
  assert.deepEqual([r.verdict,r.regressions,r.incomplete],['REGRESSION',1,0]);
  assert.equal(r.findings[0][2],'exception_cited 1/1 → 0/1');
});
