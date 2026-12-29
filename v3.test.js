'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {compare,render} = require('./index');
const {policies,series:[before,after]} = require('./examples/v3-measurements.json');

test('Regulatory RAG v3: replay 48 recorded exception trials through regrag.js', t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v3-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  assert.equal(before.plan_sha256,after.plan_sha256);
  assert.notEqual(before.utc,after.utc);
  assert.notEqual(before.results_sha256,after.results_sha256);

  function replay(series,name) {
    assert.equal(series.rows.length,24);
    const files = [1,2,3].map(repeat => {
      const cases = series.rows.filter(row => row[1] === repeat).map(row => {
        const [id,,status,retrieved,cited,units,required] = row;
        assert.equal(cited,units === required);
        return {id,status,expected_exceptions:[{retrieved,cited}]};
      });
      assert.equal(cases.length,8);
      // One UTC per batch. Preserve the recorded repeat as part of the run key.
      const report = {utc:series.utc+'#r'+repeat,corpus_sha256:series.corpus_sha256,cases};
      const file = path.join(dir,name+repeat+'.json');
      fs.writeFileSync(file,JSON.stringify(report));
      return file;
    });
    const output = path.join(dir,name+'.json');
    execFileSync(process.execPath,[path.join(__dirname,'regrag.js'),output,...files]);
    return JSON.parse(fs.readFileSync(output,'utf8'));
  }

  const a = replay(before,'baseline'), b = replay(after,'candidate');
  const hits = run => run.cases.filter(row => row.metrics.exception_cited === 1).length;
  assert.deepEqual([hits(a),hits(b)],[20,21]);
  for (const run of [a,b]) {
    const x07 = run.cases.filter(row => row.id.startsWith('X07-r'));
    assert.deepEqual(x07.map(row => row.metrics.exception_cited),[0,0,0]);
  }
  const delta = compare(a,b,policies.changeOnly);
  const bounded = compare(a,b,policies.withFloor);
  console.log('Full citations 20/24 → 21/24\nChange only\n'+render(delta)+'With floor\n'+render(bounded));
  assert.equal(delta.verdict,'PASS');
  assert.deepEqual([bounded.verdict,bounded.regressions,bounded.incomplete],['REGRESSION',1,0]);
  assert.deepEqual(bounded.findings,[['X07','REGRESSION',
    'exception_cited 0/3 violates minValue 0.6 (baseline also violated this limit at 0/3)']]);
});
