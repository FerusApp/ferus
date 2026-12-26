/** Everything the engine has to remember. What people ask and what they are answered is NOT in here. */
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';

export type Db = Database.Database;
export const sha = (x: string | Uint8Array): string => createHash('sha256').update(x).digest('hex');
export const newId = (n = 12): string => randomBytes(n).toString('base64url').replace(/[-_]/g, 'x');
export const nowSec = (): number => Math.floor(Date.now() / 1000);

const STEPS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE wallets (wallet TEXT PRIMARY KEY, seen INTEGER NOT NULL, terms INTEGER);
  CREATE TABLE sessions (hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE tokens (id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, wallet TEXT NOT NULL, name TEXT NOT NULL, made INTEGER NOT NULL, last INTEGER, most TEXT, spent TEXT NOT NULL DEFAULT '0', ended INTEGER);
  CREATE INDEX tokens_wallet ON tokens (wallet);

  -- One row per use that is paid. Amounts are millionths of a USDC.
  CREATE TABLE uses (
    n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, wallet TEXT NOT NULL, kind TEXT NOT NULL, ai TEXT, version INTEGER, model TEXT NOT NULL, host TEXT NOT NULL,
    shown INTEGER NOT NULL, paid INTEGER NOT NULL, running INTEGER NOT NULL, cost_pico TEXT NOT NULL, at INTEGER NOT NULL, words TEXT NOT NULL,
    token TEXT, box TEXT, leaf TEXT NOT NULL, batch INTEGER, charge INTEGER, taken INTEGER, ms INTEGER, first INTEGER
  );
  CREATE INDEX uses_wallet ON uses (wallet, n);
  CREATE INDEX uses_ai ON uses (ai, n);
  CREATE INDEX uses_open ON uses (charge) WHERE charge IS NULL;
  CREATE INDEX uses_batch ON uses (batch);
  CREATE TABLE batches (number INTEGER PRIMARY KEY, root TEXT NOT NULL, count INTEGER NOT NULL, at INTEGER NOT NULL, tx TEXT, state TEXT NOT NULL);
  CREATE TABLE charges (id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, number INTEGER NOT NULL, batch INTEGER NOT NULL, total INTEGER NOT NULL, at INTEGER NOT NULL, tx TEXT, state TEXT NOT NULL, why TEXT, seen INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX charges_open ON charges (state);
  CREATE INDEX charges_wallet ON charges (wallet, state);
  CREATE INDEX charges_seen ON charges (seen) WHERE seen = 0;
  -- Wallets whose last charge failed. They get no answers until it is paid.
  CREATE TABLE owing (wallet TEXT PRIMARY KEY, why TEXT NOT NULL, at INTEGER NOT NULL, tried INTEGER NOT NULL);
  -- What went from a person's wallet into a maker's wallet, as the transactions on Solana say it.
  CREATE TABLE payments (n INTEGER PRIMARY KEY AUTOINCREMENT, tx TEXT NOT NULL, at INTEGER NOT NULL, payer TEXT NOT NULL, maker TEXT NOT NULL, ai TEXT NOT NULL, through TEXT NOT NULL, uses INTEGER NOT NULL, amount INTEGER NOT NULL, paid INTEGER NOT NULL, kind TEXT NOT NULL);
  CREATE INDEX payments_maker ON payments (maker, n);
  -- Cost of answers that failed or were stopped. Nobody was charged for these.
  CREATE TABLE unpaid (n INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, kind TEXT NOT NULL, why TEXT NOT NULL, cost_pico TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX unpaid_wallet ON unpaid (wallet, at);

  CREATE TABLE ais (name TEXT PRIMARY KEY, maker TEXT NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL, category TEXT NOT NULL, state TEXT NOT NULL, made INTEGER NOT NULL, live INTEGER, picture BLOB, picture_type TEXT);
  CREATE INDEX ais_maker ON ais (maker);
  CREATE TABLE versions (
    ai TEXT NOT NULL, number INTEGER NOT NULL, config TEXT NOT NULL, content TEXT NOT NULL, amount INTEGER NOT NULL, base_ai TEXT, base_number INTEGER, line TEXT NOT NULL, line_sum INTEGER NOT NULL,
    state TEXT NOT NULL, address TEXT, result TEXT, tx TEXT, made INTEGER NOT NULL, opened INTEGER, note TEXT NOT NULL DEFAULT '', PRIMARY KEY (ai, number)
  );
  CREATE INDEX versions_base ON versions (base_ai, base_number);
  CREATE TABLE drafts (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, config TEXT NOT NULL, ai TEXT, changed INTEGER NOT NULL);
  CREATE INDEX drafts_wallet ON drafts (wallet);
  CREATE TABLE files (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, type TEXT, size INTEGER NOT NULL, letters INTEGER NOT NULL, pages INTEGER NOT NULL, hash TEXT NOT NULL, made INTEGER NOT NULL, until INTEGER, bytes BLOB);
  CREATE VIRTUAL TABLE pieces USING fts5 (text, file UNINDEXED, place UNINDEXED, tokenize = 'porter unicode61 remove_diacritics 2');
  CREATE TABLE tests (id TEXT PRIMARY KEY, ai TEXT NOT NULL, content TEXT NOT NULL, wallet TEXT NOT NULL, state TEXT NOT NULL, result TEXT, at INTEGER NOT NULL);
  CREATE INDEX tests_content ON tests (content);
  CREATE TABLE reviews (use_id TEXT PRIMARY KEY, ai TEXT NOT NULL, version INTEGER NOT NULL, wallet TEXT NOT NULL, good INTEGER NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (ai, wallet));
  CREATE TABLE reports (id TEXT PRIMARY KEY, ai TEXT NOT NULL, wallet TEXT, reason TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL);
  CREATE TABLE cases (id TEXT PRIMARY KEY, ai TEXT NOT NULL, evidence TEXT NOT NULL, answer TEXT, at INTEGER NOT NULL, state TEXT NOT NULL, tx TEXT);

  CREATE TABLE jobs (
    address TEXT PRIMARY KEY, wallet TEXT NOT NULL, nonce INTEGER NOT NULL, spec TEXT NOT NULL, hash TEXT NOT NULL, ai TEXT, version INTEGER, amount INTEGER NOT NULL, era INTEGER NOT NULL, deadline INTEGER NOT NULL,
    state TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '[]', result TEXT, paid INTEGER, why TEXT, plan TEXT, made INTEGER NOT NULL, ended INTEGER, tx TEXT
  );
  CREATE INDEX jobs_wallet ON jobs (wallet, made);
  CREATE INDEX jobs_state ON jobs (state);
  CREATE TABLE job_files (job TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (job, name));
  CREATE TABLE plans (address TEXT PRIMARY KEY, wallet TEXT NOT NULL, nonce INTEGER NOT NULL, spec TEXT NOT NULL, hash TEXT NOT NULL, ai TEXT, version INTEGER, amount INTEGER NOT NULL, era INTEGER NOT NULL, gap INTEGER NOT NULL, runs INTEGER NOT NULL, next INTEGER NOT NULL, state TEXT NOT NULL, note TEXT, made INTEGER NOT NULL);
  CREATE TABLE specs (hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, spec TEXT NOT NULL, kind TEXT NOT NULL, made INTEGER NOT NULL);
  CREATE TABLE bounties (address TEXT PRIMARY KEY, wallet TEXT NOT NULL, nonce INTEGER NOT NULL, spec TEXT NOT NULL, hash TEXT NOT NULL, amount INTEGER NOT NULL, era INTEGER NOT NULL, deadline INTEGER NOT NULL, state TEXT NOT NULL, covered INTEGER NOT NULL DEFAULT 1, winner TEXT, version INTEGER, won INTEGER, made INTEGER NOT NULL, tx TEXT);
  CREATE TABLE entries (id TEXT PRIMARY KEY, bounty TEXT NOT NULL, ai TEXT NOT NULL, version INTEGER NOT NULL, wallet TEXT NOT NULL, state TEXT NOT NULL, result TEXT, at INTEGER NOT NULL);
  CREATE INDEX entries_bounty ON entries (bounty, at);

  CREATE TABLE boxes (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, ai TEXT NOT NULL, title TEXT NOT NULL, sites TEXT NOT NULL, per_visitor INTEGER NOT NULL, most_day INTEGER NOT NULL, state TEXT NOT NULL, made INTEGER NOT NULL);
  CREATE INDEX boxes_wallet ON boxes (wallet);
  CREATE TABLE box_days (box TEXT NOT NULL, visitor TEXT NOT NULL, day INTEGER NOT NULL, count INTEGER NOT NULL, spent INTEGER NOT NULL, PRIMARY KEY (box, visitor, day));
  CREATE TABLE places (place TEXT PRIMARY KEY, state TEXT NOT NULL, result TEXT, at INTEGER NOT NULL);
  CREATE TABLE burns (tx TEXT PRIMARY KEY, usdc INTEGER NOT NULL, tokens TEXT NOT NULL, at INTEGER NOT NULL);
  `,
];

export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const have = db.pragma('user_version', { simple: true }) as number;
  for (let i = have; i < STEPS.length; i++) db.transaction(() => { db.exec(STEPS[i]!); db.pragma(`user_version = ${i + 1}`); })();
  return db;
}
/** Amounts fit into a normal number up to nine billion USDC. Anything above is a mistake and must not be written down. */
export function toNumber(x: bigint): number {
  const n = Number(x);
  if (!Number.isSafeInteger(n)) throw new RangeError('This amount is too large.');
  return n;
}
