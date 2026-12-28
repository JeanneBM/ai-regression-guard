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
  assert.deepEqual(rows[0].metrics,{exception_retrieved:1,exception_cited:0});
  assert.throws(()=>convert([sample,sample]));
  assert.throws(()=>convert([{...sample,cases:[{id:'X01',status:'answered'}]}]));
});
test('synthetic end-to-end conversion detects a citation loss',()=>{
  const base = structuredClone(sample);
  base.cases[0].expected_exceptions[0].cited=true;
  const r=compare(convert([base]),convert([sample]),require('./examples/exception-policy.json'));
  assert.deepEqual([r.verdict,r.regressions,r.incomplete],['REGRESSION',1,0]);
  assert.equal(r.findings[0][2],'exception_cited 1/1 → 0/1');
});
