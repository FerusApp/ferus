/** JavaScript in QuickJS, compiled to WebAssembly. There is nothing in there but the language: no network, no files, no clock to wait on. */
import { getQuickJS, type QuickJSContext } from 'quickjs-emscripten';

export interface CodeResult { result: string; printed: string; tests?: { call: string; gives: string; got: string; pass: boolean }[] }
const TIME = 2_000;
const MEMORY = 32 * 1024 * 1024;

export async function runCode(code: string, tests: { call: string; gives: string }[] = []): Promise<CodeResult> {
  if (code.length > 60_000) throw new Error('This is too much code.');
  const js = await getQuickJS();
  const rt = js.newRuntime();
  rt.setMemoryLimit(MEMORY);
  rt.setMaxStackSize(512 * 1024);
  const end = Date.now() + TIME;
  rt.setInterruptHandler(() => Date.now() > end);
  const vm = rt.newContext();
  let printed = '';
  try {
    const log = vm.newFunction('log', (...a) => {
      if (printed.length < 8000) printed += `${a.map((x) => show(vm.dump(x))).join(' ')}\n`;
    });
    const c = vm.newObject();
    for (const k of ['log', 'info', 'warn', 'error']) vm.setProp(c, k, log);
    vm.setProp(vm.global, 'console', c);
    c.dispose();
    log.dispose();
    const result = evaluate(vm, code);
    const done = tests.slice(0, 30).map((t) => {
      let got: string;
      try { got = evaluate(vm, `JSON.stringify(${t.call})`); } catch (e) { got = e instanceof Error ? e.message : 'It failed.'; }
      return { ...t, got: got.slice(0, 400), pass: same(got, t.gives) };
    });
    return { result: result.slice(0, 8000), printed: printed.slice(0, 8000), ...(tests.length ? { tests: done } : {}) };
  } finally {
    try { vm.dispose(); rt.dispose(); } catch { /* memory that strangers' code left behind goes away with the thread */ }
  }
}
function evaluate(vm: QuickJSContext, code: string): string {
  const r = vm.evalCode(code, 'code.js');
  if (r.error) {
    const e = vm.dump(r.error);
    r.error.dispose();
    const text = typeof e === 'object' && e ? `${e.name ?? 'Error'}: ${e.message ?? ''}` : String(e);
    throw new Error(/interrupted/.test(text) ? 'The code ran too long and was stopped.' : /out of memory/i.test(text) ? 'The code needed too much memory and was stopped.' : text);
  }
  let v: unknown;
  try { v = vm.dump(r.value); } catch { v = 'Something that cannot be shown.'; }
  if (r.value.alive) r.value.dispose();
  return show(v);
}
const show = (v: unknown): string => { if (typeof v === 'string') return v; try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
function same(got: string, want: string): boolean {
  if (got.trim() === want.trim()) return true;
  try { return JSON.stringify(JSON.parse(got)) === JSON.stringify(JSON.parse(want)); } catch { return got.replace(/^"|"$/g, '') === want.replace(/^"|"$/g, ''); }
}
