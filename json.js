'use strict';
const fs = require('node:fs');
function readJson(path) {
  const name = JSON.stringify(path).replace(/[<>|`]/g, '_');
  let raw;
  try { raw = fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) { throw new Error('Cannot read ' + name + ' (' + error.code + ')'); }
  try { return JSON.parse(raw); }
  catch (error) {
    // Node sometimes includes the document itself in syntax errors.
    const reason = error.message.split(/ at position |"/)[0].replace(/Unexpected token.*/, 'Unexpected token');
    const location = error.message.match(/at position \d+(?: \(line \d+ column \d+\))?$/)?.[0];
    throw new Error('Invalid JSON in ' + name + ' — ' + [reason,location].filter(Boolean).join(' '));
  }
}
module.exports = {readJson};
