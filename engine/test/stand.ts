/** Stand-in hosts plus the program in memory: a whole Ferus in one process, for tests. */
import type { Signer } from 'ferus-sdk/chain';
import { USDC } from '../../program/tests/world.ts';
import { StandIn } from '../dev/stand-ins.ts';
import type { Shop } from '../src/ask.ts';
import { Library, type Ready } from '../src/ais/library.ts';
import { readConfig } from '../src/ais/shape.ts';
import { Shelf } from '../src/files/shelf.ts';
import { COMPANIES } from '../src/hosts/companies.ts';
import { Router } from '../src/hosts/router.ts';
import type { HostId } from '../src/hosts/types.ts';
import type { Rates } from '../src/pricing.ts';
import { shop as till } from './helpers.ts';

export const IDS = Object.keys(COMPANIES) as HostId[];
export const stand = Object.fromEntries(IDS.map((id) => [id, new StandIn(id)])) as Record<HostId, StandIn>;
export const url = {} as Record<HostId, string>;
export const RATES: Rates = { burnPart: 1500n, margin: 2000n, perUse: 1500n, reserve: 500n };
export const up = async () => { for (const id of IDS) url[id] = `http://127.0.0.1:${await stand[id].listen(0)}/api/v1`; };
export const down = async () => { await Promise.all(IDS.map((id) => stand[id].close())); };
export async function setup(local: string[] = []) {
  for (const s of Object.values(stand)) { s.trouble = { kind: 'none', times: 0 }; s.calls = []; }
  const t = await till();
  const shelf = new Shelf(t.db);
  const shop: Shop = { router: new Router(IDS.map((id) => new COMPANIES[id].make({ url: url[id], token: 'stand-in', times: { first: 1500, gap: 1500, whole: 10_000 } }))), till: t.till, shelf, rates: async () => RATES, localServices: local };
  const a = await t.w.person(50n * USDC);
  await t.w.allow(a, 50n * USDC);
  return { ...t, shop, shelf, lib: new Library(t.db, shelf), a };
}
export const draft = (lib: Library, a: Signer, over: object = {}, amount = 30_000n, local: string[] = []): Ready =>
  lib.assemble(readConfig({ title: 'Straight Answers', about: 'Reads what you give it and says what is wrong with it.', instructions: 'You read plans and say plainly what is wrong with them. Be kind and short.', questions: ['What is wrong with my plan?'], ...over }, local), a.address, amount, null);
