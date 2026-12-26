/** What the operator decides. Money settings have no fallback here: without them the engine does not start. */
import type { HostId } from './hosts/types.ts';

export interface Settings {
  port: number;
  data: string;
  /** Address of the site, for links and for who may call the session part of the API. */
  site: string;
  rpc: string;
  /** Address of a node people's browsers may use. */
  publicRpc: string;
  program: string;
  usdc: string;
  settlerSecret: Uint8Array;
  margin: bigint;
  perUse: bigint;
  reserve: bigint;
  /** The most one wallet may have answered and not paid yet, in millionths of a USDC. A person can empty the wallet after asking. */
  mostOpen: bigint;
  /** The same for a wallet that has not paid that much yet. */
  firstOpen: bigint;
  hosts: Partial<Record<HostId, { token: string; url?: string }>>;
  /** Only on this machine. Turns on the practice wallet and shorter rhythms. */
  local: boolean;
  /** Addresses that may be called in a local setup although they are not public. */
  localServices: string[];
  settleEvery: number;
  /** A place has to pass the short exam before it is offered. */
  examModels: boolean;
  keeper: { secret: Uint8Array; swap: string; table?: string | null } | null;
  /** Amounts of $FERUS for the perks. Null: there are none and no page speaks of them. */
  perks: { front: bigint; side: bigint; room: bigint } | null;
  /** How many answers are written at the same time. */
  atOnce: number;
  jobsAtOnce: number;
  /** How many servers of our own stand in front of this one. Needed to know the address of a visitor. */
  proxies: number;
  priority: bigint;
  /** AIs that are taken off the site when the engine starts, for whoever runs it without a way into the machine. */
  off: string[];
}

const need = (env: NodeJS.ProcessEnv, k: string): string => {
  const v = env[k]?.trim();
  if (!v) throw new Error(`${k} is not set. The engine does not guess this.`);
  return v;
};
const whole = (env: NodeJS.ProcessEnv, k: string, least: bigint, most: bigint): bigint => {
  const v = need(env, k);
  if (!/^\d+$/.test(v) || BigInt(v) < least || BigInt(v) > most) throw new Error(`${k} has to be a whole number from ${least} to ${most}.`);
  return BigInt(v);
};
export const secretOf = (text: string): Uint8Array => {
  const a = JSON.parse(text) as unknown;
  if (!Array.isArray(a) || (a.length !== 64 && a.length !== 32)) throw new Error('A wallet is written as a list of 64 numbers.');
  return Uint8Array.from(a as number[]);
};

export function readSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const local = env.FERUS_LOCAL_MODE === '1';
  const hosts: Settings['hosts'] = {};
  for (const id of ['venice', 'nanogpt', 'redpill', 'chutes'] as HostId[]) {
    const token = env[`HOST_${id.toUpperCase()}_TOKEN`]?.trim();
    const url = env[`HOST_${id.toUpperCase()}_URL`]?.trim();
    if (token) hosts[id] = { token, ...(url ? { url } : {}) };
  }
  if (!Object.keys(hosts).length) throw new Error('No host has a token. Set at least HOST_VENICE_TOKEN or HOST_NANOGPT_TOKEN.');
  const rpc = need(env, 'SOLANA_RPC');
  if (local && !/^http:\/\/(127\.0\.0\.1|localhost):/.test(rpc)) throw new Error('Local mode only works with a chain on this machine.');
  const site = need(env, 'SITE').replace(/\/+$/, '');
  if (!local && !site.startsWith('https://')) throw new Error('SITE has to start with https.');
  const open = { mostOpen: whole(env, 'MOST_OPEN', 1n, 1_000_000_000n), firstOpen: whole(env, 'FIRST_OPEN', 1n, 1_000_000_000n) };
  if (open.firstOpen > open.mostOpen) throw new Error('FIRST_OPEN cannot be higher than MOST_OPEN.');
  return {
    port: Number(env.PORT ?? 8921), data: need(env, 'DATA_DIR'), site, rpc, publicRpc: env.PUBLIC_RPC?.trim() || rpc, program: need(env, 'PROGRAM'), usdc: need(env, 'USDC'),
    settlerSecret: secretOf(need(env, 'SETTLER_WALLET')),
    margin: whole(env, 'MARGIN', 0n, 100_000n), perUse: whole(env, 'PER_USE', 0n, 1_000_000n), reserve: whole(env, 'RESERVE', 0n, 10_000n), ...open,
    hosts, local, localServices: local ? (env.LOCAL_SERVICES ?? '').split(',').map((x) => x.trim()).filter(Boolean) : [],
    settleEvery: Number(env.SETTLE_EVERY ?? 600), examModels: env.EXAM_MODELS !== '0',
    keeper: env.KEEPER_WALLET?.trim() ? { secret: secretOf(env.KEEPER_WALLET), swap: need(env, 'KEEPER_SWAP'), table: env.KEEPER_TABLE?.trim() || null } : null,
    perks: ((p) => (p.every(Boolean) ? { front: BigInt(p[0]!), side: BigInt(p[1]!), room: BigInt(p[2]!) } : null))([env.PERK_FRONT, env.PERK_SIDE, env.PERK_ROOM].map((x) => x?.trim())),
    atOnce: Number(env.AT_ONCE ?? 200), jobsAtOnce: Number(env.JOBS_AT_ONCE ?? 4), proxies: Number(env.PROXIES ?? 0),
    priority: BigInt(env.PRIORITY_FEE ?? '10000'), off: (env.AIS_OFF ?? '').split(',').map((x) => x.trim()).filter(Boolean),
  };
}
