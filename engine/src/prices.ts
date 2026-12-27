/** What a use costs at most, for people who have not connected anything. Worked out by the same code that charges. */
import { prepare, type Shop } from './ask.ts';
import { MODELS, PICTURES, type Model } from './hosts/catalog.ts';
import { pictureCeiling, priceOf, speakCeiling } from './paid.ts';

/** Letters in what somebody sends. The first question of a talk, with an answer of the usual length. */
export const SIZES = [
  { id: 'question', name: 'A question', letters: 200 },
  { id: 'page', name: 'A page of text', letters: 3_000 },
  { id: 'document', name: 'A long document', letters: 30_000 },
] as const;
const PROMPT = 200;
const ALOUD = 1_000;
export interface PriceList {
  at: number;
  sizes: { id: string; name: string; letters: number }[];
  models: { id: string; name: string; from: string; about: string; sees: boolean; up: boolean; price: Record<string, string | null>; search: Record<string, string | null> }[];
  pictures: { id: string; name: string; from: string; about: string; price: string | null }[];
  aloud: { letters: number; price: string | null };
}

export async function prices(shop: Shop, up: (m: Model) => boolean): Promise<PriceList> {
  const rates = await shop.rates();
  const one = (model: string, letters: number, search: boolean): string | null => {
    try { return String(prepare(shop, { wallet: '', model, search, turns: [{ role: 'user', text: 'x'.repeat(letters) }] }, rates).shown); } catch { return null; }
  };
  const flat = async (most: () => bigint): Promise<string | null> => { try { return String(await priceOf(shop, most())); } catch { return null; } };
  const row = (id: string, search: boolean) => Object.fromEntries(SIZES.map((s) => [s.id, one(id, s.letters, search)]));
  return {
    at: Date.now(),
    sizes: SIZES.map((s) => ({ ...s })),
    models: MODELS.filter((m) => shop.router.homes(m).length).map((m) => ({ id: m.id, name: m.name, from: m.from, about: m.about, sees: m.sees, up: up(m), price: row(m.id, false), search: row(m.id, true) })),
    pictures: await Promise.all(PICTURES.map(async (p) => ({ id: p.id, name: p.name, from: p.from, about: p.about, price: await flat(() => pictureCeiling(shop, p.id, 'x'.repeat(PROMPT))) }))),
    aloud: { letters: ALOUD, price: await flat(() => speakCeiling(shop, 'x'.repeat(ALOUD))) },
  };
}
