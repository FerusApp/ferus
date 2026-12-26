/**
 * Calls to addresses strangers typed in. The name is looked up once, every address behind it has to be a public one, and
 * the connection goes to exactly the address that was checked, so it cannot change in between. No redirects.
 */
import { lookup } from 'node:dns/promises';
import { request as https } from 'node:https';
import { request as http } from 'node:http';
import { BlockList, isIP } from 'node:net';

const closed = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) closed.addSubnet(a, n, 'ipv4');
/** Only this part of the newer addresses is the public network. */
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(a, n, 'ipv6');

export function isPublic(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !closed.check(ip, 'ipv4');
  if (kind !== 6) return false;
  return open6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6');
}
export class NotAllowed extends Error {}

export interface ReachOptions {
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  ms?: number;
  most?: number;
  /** Only for a local setup: "127.0.0.1:3499" may be called although it is not public. */
  local?: string[];
  find?: (name: string) => Promise<{ address: string; family: number }[]>;
}
/** Says what is wrong with an address, or null. Used when a maker types it in and again before every call. */
export function badAddress(text: string, local: string[] = []): string | null {
  let u: URL;
  try { u = new URL(text); } catch { return 'This is not a web address.'; }
  if (local.includes(u.host)) return null;
  if (u.protocol !== 'https:') return 'The address has to start with https.';
  if (u.username || u.password) return 'The address may not hold a name or a password.';
  if (u.port && u.port !== '443') return 'Only the normal port can be used.';
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(h)) return isPublic(h) ? null : 'This address is not open to the public.';
  if (!h.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|onion|arpa)\.?$/i.test(h)) return 'This address is not open to the public.';
  return null;
}
export async function reach(text: string, o: ReachOptions = {}): Promise<{ status: number; type: string; body: string }> {
  const bad = badAddress(text, o.local);
  if (bad) throw new NotAllowed(bad);
  const u = new URL(text);
  const name = u.hostname.replace(/^\[|\]$/g, '');
  const local = o.local?.includes(u.host) ?? false;
  let to: { address: string; family: number };
  if (isIP(name)) to = { address: name, family: isIP(name) };
  else {
    let all: { address: string; family: number }[];
    try { all = await (o.find ?? ((n) => lookup(n, { all: true, verbatim: true })))(name); } catch { throw new Error('This address cannot be found.'); }
    if (!all.length || (!local && all.some((a) => !isPublic(a.address)))) throw new NotAllowed('This address is not open to the public.');
    to = all[0]!;
  }
  const most = o.most ?? 200_000;
  return new Promise((ok, no) => {
    const go = u.protocol === 'https:' ? https : http;
    const q = go({
      host: to.address, family: to.family, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method: o.method ?? 'POST',
      ...(u.protocol === 'https:' ? { servername: isIP(name) ? '' : name } : {}),
      headers: { host: u.host, 'user-agent': 'Ferus', accept: 'application/json, text/plain', ...(o.body ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(o.body)) } : {}), ...o.headers },
      timeout: 5_000,
    }, (s) => {
      if ((s.statusCode ?? 0) >= 300 && (s.statusCode ?? 0) < 400) { q.destroy(); return no(new NotAllowed('The address sends us somewhere else. That is not followed.')); }
      const parts: Buffer[] = [];
      let n = 0;
      s.on('data', (c: Buffer) => { n += c.length; if (n > most) { q.destroy(); no(new Error('The answer of this address is too large.')); } else parts.push(c); });
      s.on('end', () => ok({ status: s.statusCode ?? 0, type: String(s.headers['content-type'] ?? ''), body: Buffer.concat(parts).toString('utf8') }));
      s.on('error', no);
    });
    const t = setTimeout(() => { q.destroy(); no(new Error('This address took too long.')); }, o.ms ?? 12_000);
    q.on('close', () => clearTimeout(t));
    q.on('timeout', () => { q.destroy(); no(new Error('This address took too long.')); });
    q.on('error', (e) => no(e instanceof NotAllowed ? e : new Error('This address cannot be reached.')));
    if (o.body) q.write(o.body);
    q.end();
  });
}
