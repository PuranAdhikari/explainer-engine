// Validate one or more script.json files against the contract.
// Usage: node src/validate.js samples/*.json

import { readFileSync } from 'node:fs';
import { validateScript } from './lib.js';

let failed = 0;
for (const path of process.argv.slice(2)) {
  const r = validateScript(JSON.parse(readFileSync(path, 'utf8')));
  console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${path} (${r.chars} chars)`);
  for (const e of r.errors) console.log(`     - ${e}`);
  if (!r.ok) failed++;
}
process.exit(failed ? 1 : 0);
