/** A few threads that wait for work. A thread that hangs is ended and replaced. */
import { Worker } from 'node:worker_threads';
import type { Order } from './worker.ts';
import type { CodeResult } from './code.ts';
import type { ReadFile } from '../files/read.ts';

interface Job { order: Order; ms: number; ok: (v: any) => void; no: (e: Error) => void }
class Bench {
  readonly #free: Worker[] = [];
  readonly #wait: Job[] = [];
  #count = 0;
  #n = 0;
  readonly most = 3;

  run<T>(order: Order, ms: number): Promise<T> {
    if (this.#wait.length > 200) return Promise.reject(new Error('Too much is going on right now. Please try again in a moment.'));
    return new Promise((ok, no) => { this.#wait.push({ order, ms, ok, no }); this.#next(); });
  }
  #next(): void {
    if (!this.#wait.length) return;
    let w = this.#free.pop();
    if (!w) {
      if (this.#count >= this.most) return;
      this.#count++;
      w = new Worker(new URL('./worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 48 }, env: {}, stdout: true, stderr: true, execArgv: process.execArgv.filter((a) => a.startsWith('--conditions')) });
      w.unref();
    }
    this.#give(w, this.#wait.shift()!);
  }
  #give(w: Worker, j: Job): void {
    const id = ++this.#n;
    let over = false;
    const end = (keep: boolean) => {
      if (over) return false;
      over = true;
      clearTimeout(t);
      for (const k of ['message', 'error', 'exit']) w.removeAllListeners(k);
      if (keep) this.#free.push(w); else { this.#count--; w.on('error', () => {}); void w.terminate(); }
      return true;
    };
    const t = setTimeout(() => { if (end(false)) { j.no(new Error('It took too long and was stopped.')); this.#next(); } }, j.ms);
    w.on('message', (m: { id: number; value?: unknown; problem?: string }) => {
      if (m.id !== id || !end(true)) return;
      if (m.problem !== undefined) j.no(new Error(m.problem)); else j.ok(m.value);
      this.#next();
    });
    w.on('error', () => { if (end(false)) { j.no(new Error('It needed too much memory and was stopped.')); this.#next(); } });
    w.on('exit', () => { if (end(false)) { j.no(new Error('It was stopped.')); this.#next(); } });
    w.postMessage({ id, order: j.order });
  }
  async close(): Promise<void> { await Promise.all(this.#free.splice(0).map((w) => w.terminate())); this.#count = 0; }
}
export const bench = new Bench();
export const inSandbox = (code: string, tests?: { call: string; gives: string }[]): Promise<CodeResult> => bench.run({ do: 'code', code, ...(tests ? { tests } : {}) }, 8_000);
export const readInThread = (name: string, bytes: Uint8Array): Promise<ReadFile> => bench.run({ do: 'read', name, bytes }, 25_000);
export const makeXlsx = (text: string): Promise<Uint8Array> => bench.run({ do: 'xlsx', text }, 10_000);
export const makeDocx = (text: string): Promise<Uint8Array> => bench.run({ do: 'docx', text }, 10_000);
