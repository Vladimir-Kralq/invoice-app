import 'server-only';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ApiError, erpBaseUrl } from './erpnext';

type Phase = 'creating' | 'draft' | 'submitting' | 'posted';
type Database = {
  exec(sql: string): void;
  prepare(sql: string): {get(...args: string[]): unknown; run(...args: string[]): {changes: number | bigint}};
  close(): void;
};
export type Operation = { id: string; phase: Phase; name: string; fingerprint: string };

export function paymentJournal(invoice: string) {
  const sqlite = process.getBuiltinModule?.('node:sqlite') as {DatabaseSync: new (file: string) => Database} | undefined;
  if (!sqlite) throw new ApiError(503, 'За защита от двойно плащане е необходим Node.js със SQLite.');
  const dir = process.env.NOTA_DRAFT_STATE_DIR || path.join(process.cwd(), '.nota-invoice-state');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new sqlite.DatabaseSync(path.join(dir, 'payment-operations.sqlite'));
  const key = JSON.stringify([erpBaseUrl(), invoice]);
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS operations (invoice TEXT PRIMARY KEY, id TEXT NOT NULL, phase TEXT NOT NULL, name TEXT NOT NULL, fingerprint TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS generations (invoice TEXT PRIMARY KEY, generation TEXT NOT NULL)');
  return {
    generation: () => (db.prepare('SELECT generation FROM generations WHERE invoice=?').get(key) as {generation:string} | undefined)?.generation || '',
    retire(op: Operation) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (db.prepare('DELETE FROM operations WHERE invoice=? AND id=?').run(key, op.id).changes)
          db.prepare('INSERT OR REPLACE INTO generations VALUES (?,?)').run(key, op.id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    get: () => db.prepare('SELECT * FROM operations WHERE invoice=?').get(key) as Operation | undefined,
    claim: (id: string, fingerprint: string, generation: string) => !!db.prepare(`
      INSERT OR IGNORE INTO operations SELECT ?, ?, 'creating', '', ?
      WHERE COALESCE((SELECT generation FROM generations WHERE invoice=?), '') = ?`
    ).run(key, id, fingerprint, key, generation).changes,
    move: (op: Operation, phase: Phase, name: string) => !!db.prepare('UPDATE operations SET phase=?, name=? WHERE invoice=? AND id=? AND phase=?').run(phase, name, key, op.id, op.phase).changes,
    clear: (op: Operation) => db.prepare('DELETE FROM operations WHERE invoice=? AND id=? AND phase=?').run(key, op.id, op.phase),
    close: () => db.close(),
  };
}
