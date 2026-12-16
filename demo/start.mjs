// npm run demo: starts the demo ERP and the app together. Add --production for an optimised build.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createErp } from './erp-server.mjs';
import { demoUser } from './data.mjs';

const production = process.argv.includes('--production');
const port = process.env.PORT || '3000';
const erp = createErp().listen(Number(process.env.DEMO_ERP_PORT || 8099), '127.0.0.1');
await once(erp, 'listening');
// The demo ERP forgets its documents, so the app's retry records must be fresh as well.
const state = await mkdtemp(path.join(os.tmpdir(), 'nota-demo-'));
// Explicit values win over .env.local, so the demo can never reach a real ERP.
const env = { ...process.env, ERPNEXT_BASE_URL: `http://127.0.0.1:${erp.address().port}`, NOTA_ALLOW_LOOPBACK_HTTP_ERP: 'true', NOTA_ENABLE_DRAFT_CREATION: 'true',
  NOTA_DRAFT_CREATION_ALLOWED_USERS: '', NOTA_DRAFT_STATE_DIR: state, NOTA_TEST_DIST: '', NEXT_PUBLIC_DEMO: 'true', NODE_ENV: production ? 'production' : 'development' };
const next = args => spawn(process.execPath, ['node_modules/next/dist/bin/next', ...args], { stdio: 'inherit', env });
let app;
async function stop(code) { app?.kill(); erp.close(); erp.closeAllConnections(); await rm(state, { recursive: true, force: true }); process.exit(code); }
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void stop(0));
if (production) { const [code] = await once(next(['build']), 'exit'); if (code) await stop(code); }
app = next([production ? 'start' : 'dev', '--port', port]);
console.log(`\nDemo: http://localhost:${port}  user: ${demoUser.user}  password: ${demoUser.password}\n`);
app.on('exit', code => void stop(code ?? 1));
