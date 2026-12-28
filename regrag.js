'use strict';
const fs = require('node:fs');
const {readJson} = require('./json');

// Completed runs. In the last two the reader received no answer.
const COMPLETED = ['answered','insufficient_evidence','review_required'];

function convert(reports) {
  const corpus = reports[0]?.corpus_sha256;
  if (!/^[a-f0-9]{64}$/.test(corpus ?? '')) throw new Error('Expected corpus_sha256');
  const cases = [], seenRuns = new Set();
  let reference;
  for (const [i, report] of reports.entries()) {
    if (report.corpus_sha256 !== corpus || !Array.isArray(report.cases) || !report.cases.length)
      throw new Error('Expected non-empty regrag reports from one corpus');
    if (!report.utc || seenRuns.has(report.utc)) throw new Error('Missing or duplicated run UTC');
    seenRuns.add(report.utc);
    const ids = new Set();
    for (const item of report.cases) {
      if (typeof item.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(item.id)
          || item.id.length + String(i+1).length + 2 > 80 || ids.has(item.id))
        throw new Error('Invalid or repeated regrag case ID');
      ids.add(item.id);
      const row = {id:item.id+'-r'+(i+1),status:'INCONCLUSIVE'};
      if (COMPLETED.includes(item.status)) {
        const answered = item.status === 'answered';
        const expected = item.expected_exceptions;
        if (!Array.isArray(expected) || !expected.length ||
            !expected.every(e => typeof e?.retrieved === 'boolean' && typeof e.cited === 'boolean'))
          throw new Error('Missing exception evidence for '+item.id);
        row.status = 'PASS';
        row.metrics = {
          answered: Number(answered),
          exception_retrieved: Number(expected.every(e => e.retrieved)),
          exception_cited: Number(answered && expected.every(e => e.cited))
        };
      } else if (item.status === 'timeout') row.status = 'TIMEOUT';
      cases.push(row);
    }
    const signature = JSON.stringify([...ids].sort());
    if (i && signature !== reference) throw new Error('Inconsistent repeat case sets');
    reference = signature;
  }
  return {suite:'exceptions-'+corpus,cases};
}
if (require.main === module) {
  try {
    const [output,...inputs] = process.argv.slice(2);
    if (!inputs.length) throw new Error('Usage: node regrag.js output.json report.json [repeat.json ...]');
    const data = convert(inputs.map(readJson));
    fs.writeFileSync(output,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
module.exports = {convert};
