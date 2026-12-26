import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { StandIn, type Kind } from '../dev/stand-ins.ts';
import { clean, COMPANIES } from '../src/hosts/companies.ts';
import { Clean } from '../src/hosts/common.ts';
import { MODELS, modelById, PICTURES, SEARCHER, SPEAKER, LISTENER } from '../src/hosts/catalog.ts';
import { NoHost, Purse, Router, type Answer, type AskEvent, type AskOptions } from '../src/hosts/router.ts';
import type { HostId } from '../src/hosts/types.ts';
import { mostTokensIn } from '../src/pricing.ts';

export const IDS = Object.keys(COMPANIES) as HostId[];
const stand = Object.fromEntries(IDS.map((id) => [id, new StandIn(id)])) as Record<HostId, StandIn>;
const url = {} as Record<HostId, string>;
const make = () => new Router(IDS.map((id) => new COMPANIES[id].make({ url: url[id], token: 'stand-in', times: { first: 400, gap: 300, whole: 5000 } })));
before(async () => { for (const id of IDS) url[id] = `http://127.0.0.1:${await stand[id].listen(0)}/api/v1`; });
after(async () => { await Promise.all(IDS.map((id) => stand[id].close())); });
const calm = () => { for (const s of Object.values(stand)) { s.trouble = { kind: 'none', times: 0 }; s.calls = []; s.priceTimes = 1; } };
const trouble = (id: HostId, kind: Kind, times = 99) => { stand[id].trouble = { kind, times }; };

const GLM = modelById('glm-5.3-flash-uncensored')!;
const ask = 'Is it a good plan to open a cafe?';
async function run(r: Router, o: Partial<AskOptions> = {}): Promise<{ events: AskEvent[]; shown: string; answer: Answer; purse: Purse }> {
  const messages = o.messages ?? [{ role: 'user' as const, content: ask }];
  const model = o.model ?? GLM;
  const purse = o.purse ?? new Purse(r.ceiling(model, mostTokensIn(messages, o.tools), 800));
  const g = r.ask({ model, messages, maxTokens: 800, purse, ...o });
  const events: AskEvent[] = [];
  let shown = '';
  for (;;) {
    const n = await g.next();
    if (n.done) return { events, shown, answer: n.value, purse };
    events.push(n.value);
    if (n.value.kind === 'text') shown += n.value.text;
    if (n.value.kind === 'again') shown = '';
  }
}

test('every host answers in a stream, through the same call, for every model', async () => {
  calm();
  const r = make();
  for (const m of MODELS) for (const h of m.homes) {
    const one = new Router([r.hosts.get(h.host)!]);
    const x = await run(one, { model: m });
    assert.equal(x.answer.host, h.host);
    assert.equal(x.answer.text, x.shown);
    assert.ok(x.shown.length > 40);
    assert.ok(x.answer.cost > 0n && x.answer.cost <= x.purse.most);
  }
});
test('Venice gets no system text of its own, and no host sees which wallet asks', async () => {
  calm();
  await run(make());
  assert.equal(stand.venice.calls[0]!.body.venice_parameters.include_venice_system_prompt, false);
  assert.ok(!/wallet|user_id|"user":"/.test(JSON.stringify(stand.venice.calls[0]!.body)));
});
test('the cheapest place is asked first', async () => {
  calm();
  assert.equal((await run(make())).answer.host, 'venice');
  assert.equal((await run(make(), { model: modelById('qwen4-35b-uncensored')! })).answer.host, 'redpill');
});
for (const kind of ['down', 'slow', 'busy', 'account', 'refuse', 'empty', 'other-model'] as Kind[]) {
  test(`another company takes over when the first one is ${kind}`, async () => {
    calm();
    const r = make();
    trouble('venice', kind);
    const x = await run(r);
    assert.notEqual(x.answer.host, 'venice');
    assert.ok(x.shown.length > 40);
    assert.ok(x.purse.spent <= x.purse.most);
    if (kind === 'refuse') return;
    // It rests, so the next question goes straight to the one that works.
    stand.venice.calls = [];
    await run(r);
    assert.equal(stand.venice.calls.length, 0);
  });
}
for (const kind of ['half', 'stall', 'garbage'] as Kind[]) {
  test(`an answer that breaks off (${kind}) starts again somewhere else and says so`, async () => {
    calm();
    trouble('venice', kind);
    const x = await run(make());
    assert.deepEqual(x.events.filter((e) => e.kind === 'again'), [{ kind: 'again', host: 'Venice' }]);
    assert.equal(x.shown, x.answer.text);
    assert.ok(x.purse.spent > x.answer.cost, 'the half answer is counted too');
    assert.ok(x.purse.spent <= x.purse.most);
  });
}
test('when nobody answers there is a clear end, and nothing hangs', async () => {
  calm();
  for (const id of IDS) trouble(id, 'down');
  await assert.rejects(run(make()), (e) => e instanceof NoHost && /No company/.test(e.message));
});
test('a host that worked again after its rest is used again', async () => {
  calm();
  const r = make();
  trouble('venice', 'down', 1);
  await run(r);
  const t = Date.now();
  r.now = () => t + 60_000;
  assert.equal((await run(r)).answer.host, 'venice');
});
test('a host that claims absurd counts is not believed', async () => {
  calm();
  trouble('venice', 'lies');
  const x = await run(make());
  assert.ok(x.answer.cost <= x.purse.most);
});
test('missing counts are taken at the ceiling, never at nothing', async () => {
  calm();
  trouble('venice', 'no-usage');
  const x = await run(make());
  assert.ok(x.answer.cost > 0n);
  assert.ok(x.answer.cost <= x.purse.most);
});
test('no call starts that could end above the money that is left', async () => {
  calm();
  await assert.rejects(run(make(), { purse: new Purse(1n) }), (e) => e instanceof NoHost && e.why === 'budget');
  assert.equal(IDS.reduce((a, id) => a + stand[id].calls.length, 0), 0);
});
test('plain access through the API only uses companies that allow it', async () => {
  calm();
  const r = make();
  for (const m of MODELS) for (const h of r.homes(m, true)) assert.ok(['nanogpt', 'redpill'].includes(h.host));
  const x = await run(r, { resale: true });
  assert.equal(x.answer.host, 'nanogpt');
  assert.equal(stand.venice.calls.length + stand.chutes.calls.length, 0);
});
test('the lists are read again: new prices count, a missing model is left out, a wild price is not believed', async () => {
  calm();
  const r = make();
  assert.ok((await r.refresh()).every((x) => x.ok && x.changed === 0));
  stand.venice.priceTimes = 3;
  await r.refresh();
  assert.equal(r.price(GLM.homes[0]!).in, GLM.homes[0]!.price.in * 3n);
  assert.notEqual(r.homes(GLM)[0]!.host, 'venice');
  stand.venice.priceTimes = 40;
  await r.refresh();
  assert.ok(!r.homes(GLM).some((h) => h.host === 'venice'));
  stand.venice.priceTimes = 1;
  stand.venice.trouble = { kind: 'gone', times: 99, model: 'glm-5-3-flash-uncensored' };
  await r.refresh();
  assert.ok(!r.homes(GLM).some((h) => h.host === 'venice'));
});
test('pictures, voice out, voice in and search work, with a second company behind each', async () => {
  calm();
  const r = make();
  const p = () => new Purse(1_000_000_000_000n);
  for (const kind of ['none', 'down'] as Kind[]) {
    for (const first of ['venice', 'nanogpt'] as HostId[]) {
      calm();
      if (kind === 'down') trouble(first, 'down');
      const now = Date.now() + 1e7 * Math.random();
      r.now = () => now;
      const pic = await r.one(PICTURES[0]!.homes, 1n, p(), (h, model) => h.picture?.({ model, prompt: 'a horse in the mist', shape: 'wide' }));
      assert.equal(pic.value.type, 'image/png');
      assert.ok((await r.one(SPEAKER.homes, 1n, p(), (h, model) => h.speak?.({ model, text: 'Hello there', voice: 'af_bella' }))).value.bytes.length > 100);
      assert.match((await r.one(LISTENER.homes, 3n, p(), (h, model) => h.listen?.({ model, bytes: new Uint8Array(400), type: 'audio/webm' }))).value, /plan/);
      const s = await r.one(SEARCHER.homes, 1n, p(), (h) => h.search?.({ query: 'wild horses', count: 3 }));
      assert.equal(s.value.length, 3);
      assert.match(s.value[0]!.url, /^https:/);
      if (kind === 'down') for (const x of [pic, s]) assert.notEqual(x.host, first);
    }
  }
});
test('a person who stops an answer stops the host too', async () => {
  calm();
  stand.venice.pace = 20;
  const c = new AbortController();
  const g = make().ask({ model: GLM, messages: [{ role: 'user', content: ask }], maxTokens: 800, purse: new Purse(10n ** 12n), signal: c.signal });
  await g.next(); await g.next(); await g.next();
  c.abort();
  await assert.rejects(async () => { for (;;) if ((await g.next()).done) return; }, { name: 'AbortError' });
  stand.venice.pace = 0;
});

test('a mark that a model lets slip never reaches the answer, however it is cut', () => {
  const run = (s: string, n: number) => { const c = new Clean(); let out = ''; for (let i = 0; i < s.length; i += n) out += c.take(s.slice(i, i + n)); return out + c.end(); };
  for (let n = 1; n < 60; n++) {
    assert.equal(run('Hello! How can<ds_safety>[1, 1, 1]</ds_safety> \nI help you today?', n), 'Hello! How can I help you today?');
    assert.equal(run('<ds_safety>[1]</ds_safety>\nYes.', n), 'Yes.');
    assert.equal(run('Done.<ds_safety>[1, 0]</ds_safety>', n), 'Done.');
    assert.equal(run('if (a < b) <div> <ds_ <<ds_safe x', n), 'if (a < b) <div> <ds_ <<ds_safe x');
    assert.equal(run('a <', n), 'a <');
    assert.equal(run('Cut off<ds_safety>[1, ', n), 'Cut off');
  }
  assert.equal(run(`<ds_safety>${'x'.repeat(400)}`, 7).length > 300, true);
});

test('titles from the web are plain words again', () => {
  assert.equal(clean('Node.js v26.15.0 &amp; Release <b>Date</b>', 200), 'Node.js v26.15.0 & Release Date');
  assert.equal(clean('It&#39;s &quot;new&quot; &#x2014; &amp;lt;b&amp;gt;', 200), 'It\'s "new" \u2014 &lt;b&gt;');
  assert.equal(clean('&#0; &#xD800; &bogus;', 200), '&#0; &#xD800; &bogus;');
});
