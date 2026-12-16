// Pure policy/config tests: no servers, credentials or network operations.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
async function load(file) {
  const source = await readFile(file, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}
const { validateErpTarget } = await load('src/lib/erp-target.ts');
const { draftWritesEnabled } = await load('src/lib/draft-policy.ts');
const production = { NODE_ENV: 'production' };
assert.equal(draftWritesEnabled('employee', production), false);
for (const value of ['false', '1', 'TRUE', '', undefined]) assert.equal(draftWritesEnabled('employee', { ...production, NOTA_ENABLE_DRAFT_CREATION: value }), false);
assert.equal(draftWritesEnabled('employee', { ...production, NOTA_ENABLE_DRAFT_CREATION: 'true' }), true);
const restricted = { ...production, NOTA_ENABLE_DRAFT_CREATION: 'true', NOTA_DRAFT_CREATION_ALLOWED_USERS: ' Employee@company.test ' };
assert.equal(draftWritesEnabled('employee@company.test', restricted), true);
assert.equal(draftWritesEnabled('another@company.test', restricted), false);
assert.equal(draftWritesEnabled(undefined, restricted), false);
assert.equal(draftWritesEnabled('employee', { ...restricted, NODE_ENV: 'development' }), false);
assert.equal(draftWritesEnabled('employee', { NOTA_ENABLE_DRAFT_CREATION: 'true', NODE_ENV: 'development', ERPNEXT_BASE_URL: 'http://127.0.0.1:3015' }), true);
assert.throws(() => validateErpTarget('http://127.0.0.1:8099', false));
assert.equal(validateErpTarget('http://127.0.0.1:8099', true).origin, 'http://127.0.0.1:8099');
for (const url of ['http://192.0.2.10', 'http://erp.company.test', 'http://127.0.0.1.attacker.test', 'https://user:secret@erp.test', 'https://erp.test?sid=secret', 'javascript:alert(1)']) {
  assert.throws(() => validateErpTarget(url, true));
}
assert.equal(validateErpTarget('https://erp.company.test', false).origin, 'https://erp.company.test');
assert.throws(() => validateErpTarget('https://erp.company.test', false, true));
assert.equal(validateErpTarget('http://127.0.0.1:3015', false, true).hostname, '127.0.0.1');
console.log('PASS: default-off writes, employee allowlist, mode-independent writes and loopback-only HTTP opt-in. No network calls made.');
