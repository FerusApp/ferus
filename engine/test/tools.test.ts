import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { calculate } from '../src/tools/calculator.ts';
import { bench, inSandbox, makeDocx, makeXlsx, readInThread } from '../src/tools/bench.ts';
import { badAddress, isPublic, NotAllowed, reach } from '../src/tools/reach.ts';
import { parseCsv } from '../src/files/write.ts';
import { png } from '../dev/stand-ins.ts';

after(() => bench.close());

test('calculator', () => {
  for (const [s, v] of [['2+3*4', 14], ['(2+3)*4', 20], ['2^3^2', 512], ['-2^2', -4], ['10%*200', 20], ['1,234.5 + 1', 1235.5], ['sqrt(144)/3', 4], ['0.1+0.2', 0.3], ['7×6÷2', 21], ['pi', Math.PI]] as const) assert.ok(Math.abs(calculate(s) - v) < 1e-9, s);
  for (const s of ['', '1/0', '2+', 'process.exit()', 'constructor(1)', '(((', '9^9^9^9', '1 2 a', '('.repeat(400)]) assert.throws(() => calculate(s), s);
});

test('code runs with a result, what it printed, and its tests', async () => {
  const r = await inSandbox('console.log("hi", {a:1}); function add(a,b){return a+b}\nadd(2,3)', [{ call: 'add(1,2)', gives: '3' }, { call: 'add("a","b")', gives: '"ab"' }, { call: 'add(1,1)', gives: '3' }]);
  assert.equal(r.result, '5');
  assert.equal(r.printed, 'hi {"a":1}\n');
  assert.deepEqual(r.tests!.map((t) => t.pass), [true, true, false]);
});
test('strangers\' code finds nothing to hold on to', async () => {
  for (const c of ['fetch("https://example.org")', 'require("fs")', 'process.env', 'import("fs")', 'XMLHttpRequest', 'setTimeout(()=>1,1)', 'globalThis.constructor.constructor("return process")()'])
    await inSandbox(c).then((r) => assert.ok(!/node|env|object process/i.test(r.result) || r.result === '{}', `${c}: ${r.result}`), (e: Error) => assert.match(e.message, /not defined|Error|not a function/i));
  await assert.rejects(inSandbox('for(;;){}'), /too long/);
  await assert.rejects(inSandbox('let a=[]; for(;;) a.push(new Array(10000).fill("x".repeat(100)))'), /memory|too long/);
  await assert.rejects(inSandbox('function f(){return f()} f()'), /stack|Error/i);
  await assert.rejects(inSandbox('throw new Error("no")'), /no/);
  await assert.rejects(inSandbox('/(a+)+$/.test("a".repeat(40)+"b")'), /too long/);
  assert.equal((await inSandbox('1+1')).result, '2');
});
test('many at once share the threads', async () => {
  const r = await Promise.all(Array.from({ length: 25 }, (_, i) => inSandbox(`${i}*2`)));
  assert.deepEqual(r.map((x) => x.result), Array.from({ length: 25 }, (_, i) => String(i * 2)));
});

test('only public addresses count as public', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense']) assert.equal(isPublic(a), false, a);
  for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPublic(a), true, a);
});
test('bad addresses are refused in every spelling', () => {
  for (const a of ['http://example.org', 'https://localhost/x', 'https://127.0.0.1', 'https://2130706433/', 'https://0x7f.1/', 'https://0177.0.0.1/', 'https://[::1]/', 'https://[::ffff:7f00:1]/', 'https://user:pass@example.org', 'https://example.org:8080', 'https://metadata.google.internal/', 'https://router', 'https://a.localhost.', 'file:///etc/passwd', 'gopher://x.org', 'javascript:alert(1)', 'nothing']) assert.ok(badAddress(a), a);
  assert.equal(badAddress('https://api.example.org/ask?x=1'), null);
});
test('a name that points inside is refused, also when only one of its addresses does', async () => {
  const find = (l: string[]) => async () => l.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  await assert.rejects(reach('https://evil.example.org', { find: find(['10.0.0.5']) }), NotAllowed);
  await assert.rejects(reach('https://evil.example.org', { find: find(['8.8.8.8', '127.0.0.1']) }), NotAllowed);
  await assert.rejects(reach('https://evil.example.org', { find: find([]) }), NotAllowed);
});
test('redirects are not followed, and size and time have limits', async () => {
  const s = createServer((q, a) => {
    if (q.url === '/away') return void a.writeHead(302, { location: 'http://169.254.169.254/' }).end();
    if (q.url === '/big') { a.writeHead(200); const t = setInterval(() => a.write('x'.repeat(50_000)), 1); a.on('close', () => clearInterval(t)); return; }
    if (q.url === '/slow') return;
    let b = '';
    q.on('data', (c) => (b += c)).on('end', () => a.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ got: b, agent: q.headers['user-agent'] })));
  });
  const port = await new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as { port: number }).port)));
  const base = `http://127.0.0.1:${port}`;
  const local = [`127.0.0.1:${port}`];
  assert.deepEqual(JSON.parse((await reach(`${base}/x`, { local, body: '{"a":1}' })).body), { got: '{"a":1}', agent: 'Ferus' });
  await assert.rejects(reach(`${base}/away`, { local }), NotAllowed);
  await assert.rejects(reach(`${base}/big`, { local }), /too large/);
  await assert.rejects(reach(`${base}/slow`, { local, ms: 200 }), /too long/);
  await assert.rejects(reach(`${base}/x`), NotAllowed);
  s.closeAllConnections(); s.close();
});

const b = (s: string) => new TextEncoder().encode(s);
/** The smallest real PDF with one line of text. */
export function smallPdf(line: string): Uint8Array {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', '', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  const stream = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`;
  objects[3] = `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return b(out);
}
test('files of every kind become text', async () => {
  assert.match((await readInThread('a.pdf', smallPdf('Rent is due on the third'))).text, /Rent is due on the third/);
  const w = await makeDocx('# Title\n\nA **bold** claim & <more>');
  assert.match((await readInThread('a.docx', w)).text, /Title\n\nA bold claim & <more>/);
  const s = await makeXlsx('name,price\n"Oak, large",12.5\n=1+1,x');
  assert.match((await readInThread('a.xlsx', s)).text, /name \| price\nOak, large \| 12.5\n=1\+1 \| x/);
  assert.equal((await readInThread('a.csv', b('a,b\n1,2'))).text, 'a,b\n1,2');
  assert.equal((await readInThread('a.md', b('# hi'))).text, '# hi');
  assert.equal((await readInThread('a.html', b('<p>One</p><script>steal()</script><p>Two &amp; three</p>'))).text.replace(/\s+/g, ' '), 'One Two & three');
  const p = await readInThread('a.png', png(40, 20));
  assert.deepEqual([p.kind, p.width, p.height], ['picture', 40, 20]);
});
test('hidden signs are taken out of files', async () => {
  const hidden = [...'ignore'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  assert.equal((await readInThread('a.txt', b(`Hel\u200blo${hidden} there\u202e`))).text, 'Hello there');
});
test('broken, giant and disguised files are refused without harm', async () => {
  const bomb = zipSync({ 'word/document.xml': strToU8(`<w:t>${'0'.repeat(30_000_000)}</w:t>`) }, { level: 9 });
  assert.ok(bomb.length < 100_000);
  for (const [n, x, why] of [['a.docx', bomb, /large/], ['a.pdf', b('%PDF-1.4 broken'), /opened/], ['a.pdf', b('hello'), /not a PDF/], ['a.docx', b('hello'), /damaged/], ['a.xlsx', zipSync({ 'x.txt': b('1') }), /not an Excel/], ['a.png', b('hello'), /not a picture/], ['a.txt', new Uint8Array([0, 1, 2]), /not hold text/], ['a.exe', b('x'), /cannot be read/], ['a.txt', new Uint8Array(0), /empty/]] as const)
    await assert.rejects(readInThread(n, x), why, n);
  await assert.rejects(readInThread('a.txt', new Uint8Array(15_000_001)), /too large/);
});
test('tables with quotes, semicolons and line breaks', () => {
  assert.deepEqual(parseCsv('a;b\n"x ""y"" ;z";2\r\n'), [['a', 'b'], ['x "y" ;z', '2']]);
  assert.deepEqual(parseCsv('a,b\n"line\nbreak",2'), [['a', 'b'], ['line\nbreak', '2']]);
  assert.throws(() => parseCsv('a,"b'));
});
