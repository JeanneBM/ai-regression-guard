const test = require('node:test');
const assert = require('node:assert/strict');
const {compare} = require('./index');
const base = require('./examples/baseline.json');
const candidate = require('./examples/candidate.json');
const policy = require('./examples/policy.json');
function run(change, rules=policy) {
  const b = structuredClone(base);
  change(b.cases[0], b);
  return compare(base,b,rules);
}
test('improved mean hides lost citation',()=>{
  const result = compare(base,candidate,policy);
  assert.equal(result.verdict,'REGRESSION');
  assert.equal(result.findings[0][0],'X01-r1');
});
test('order independent',()=>assert.equal(run((_,b)=>b.cases.reverse()).verdict,'PASS'));
for (const status of ['TIMEOUT','INCONCLUSIVE','SETUP_FAIL','AGENT_FAIL'])
  test(status,()=>assert.equal(run(a=>a.status=status).verdict,status==='AGENT_FAIL'?'REGRESSION':'INCONCLUSIVE'));
test('missing trial',()=>assert.equal(run((_,b)=>b.cases.pop()).incomplete,1));
test('extra trial',()=>assert.equal(run((a,b)=>b.cases.push({...a,id:'new'})).incomplete,1));
test('missing metric and regression both retained',()=>{
  const r=run(a=>{delete a.metrics.cost_usd; a.metrics.exception_cited=0});
  assert.deepEqual([r.verdict,r.regressions,r.incomplete],['INCONCLUSIVE',1,1]);
});
test('20% inclusive',()=>assert.equal(run(a=>a.metrics.cost_usd=.012).verdict,'PASS'));
test('over budget',()=>assert.equal(run(a=>a.metrics.cost_usd=.0121).regressions,1));
test('duplicate',()=>assert.throws(()=>run((a,b)=>b.cases.push(a))));
test('suite mismatch',()=>assert.throws(()=>run((a,b)=>b.suite='other')));
test('invalid metric',()=>assert.throws(()=>run(a=>a.metrics.cost_usd=null)));
test('unsafe label',()=>assert.throws(()=>run(a=>a.id='x\n::warning::')));
test('typo in policy',()=>assert.throws(()=>run(()=>{},{cost:{direction:'lower',tolerence:1}})));
test('action outputs and exit codes',t=>{
  const fs=require('node:fs'), path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'guard-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const [file,fail,code,verdict] of [['baseline','true',0,'PASS'],['candidate','true',1,'REGRESSION'],['candidate','false',0,'REGRESSION'],['missing','false',2,'INVALID']]) {
    const out=path.join(dir,file+fail);
    const result=require('node:child_process').spawnSync(process.execPath,['index.js'],{cwd:__dirname,env:{
      INPUT_BASELINE:'examples/baseline.json', INPUT_CURRENT:'examples/'+file+'.json',INPUT_POLICY:'examples/policy.json',
      'INPUT_FAIL-ON-REGRESSION':fail,GITHUB_OUTPUT:out,GITHUB_STEP_SUMMARY:out+'.md'}});
    assert.equal(result.status,code);
    assert.ok(fs.readFileSync(out,'utf8').startsWith('verdict='+verdict+'\n'));
    assert.ok(fs.readFileSync(out+'.md','utf8').includes(verdict));
  }
});
