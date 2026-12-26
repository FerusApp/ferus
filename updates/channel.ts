/** Sends a post to the channel. One message per post: the picture or the film, the text under it and a button to the page. */
import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { esc, type Post } from './page.ts';

/** The channel said no and nothing was sent. Another try is fine. */
export class NotSent extends Error { wait: number; constructor(why: string, wait = 60) { super(why); this.wait = wait; } }
/** Nobody knows whether it was sent. Trying again could post it twice, so it is left alone. */
export class Unclear extends Error {}

const MOST = 1024; // letters under a picture or a film
export function caption(p: Post): string {
  const link = p.link?.to.startsWith('http') ? [p.link.to] : [];
  // Paragraphs are left out from the end until it fits. The whole text is one press away.
  for (let n = p.text.length; n >= 0; n--) {
    const plain = [p.title, ...p.text.slice(0, n), ...link].join('\n\n');
    if (plain.length <= MOST) return [`<b>${esc(p.title)}</b>`, ...p.text.slice(0, n).map(esc), ...link.map(esc)].join('\n\n');
  }
  return `<b>${esc(p.title.slice(0, 900))}</b>`;
}
export function channel(o: { token: string; to: string; site: string; api?: string }) {
  return async (p: Post, file: (name: string) => string): Promise<number> => {
    const f = new FormData();
    f.set('chat_id', o.to); f.set('caption', caption(p)); f.set('parse_mode', 'HTML');
    f.set('reply_markup', JSON.stringify({ inline_keyboard: [[{ text: 'Open on ferus.app', url: `${o.site}/updates/${p.slug}` }]] }));
    const name = p.video ?? p.picture.file;
    f.set(p.video ? 'video' : 'photo', await openAsBlob(file(name)), basename(name));
    if (p.video) { f.set('supports_streaming', 'true'); f.set('width', String(p.picture.w)); f.set('height', String(p.picture.h)); }
    let r: Response, j: any;
    // The address holds the token, so no error of the call itself is passed on.
    try { r = await fetch(`${o.api ?? 'https://api.telegram.org'}/bot${o.token}/${p.video ? 'sendVideo' : 'sendPhoto'}`, { method: 'POST', body: f, signal: AbortSignal.timeout(180_000) }); j = await r.json(); } catch { throw new Unclear('The channel did not answer.'); }
    if (j?.ok === true) return Number(j.result.message_id);
    if (r.status >= 500) throw new Unclear(`The channel answered ${r.status}.`);
    throw new NotSent(String(j?.description ?? r.status).slice(0, 200), Number(j?.parameters?.retry_after ?? 60));
  };
}
