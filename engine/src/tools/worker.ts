/**
 * Runs in its own thread: strangers' code and strangers' files. It has no network, no disk and little memory, and the
 * main thread ends it when it takes too long.
 */
import { parentPort } from 'node:worker_threads';
import { readFile } from '../files/read.ts';
import { runCode } from './code.ts';
import { fromRows, toDocx } from '../files/write.ts';

export type Order =
  | { do: 'code'; code: string; tests?: { call: string; gives: string }[] }
  | { do: 'read'; name: string; bytes: Uint8Array }
  | { do: 'xlsx'; text: string }
  | { do: 'docx'; text: string };

parentPort?.on('message', async ({ id, order }: { id: number; order: Order }) => {
  try {
    const value =
      order.do === 'code' ? await runCode(order.code, order.tests) : order.do === 'read' ? await readFile(order.name, order.bytes) : order.do === 'xlsx' ? fromRows(order.text) : toDocx(order.text);
    parentPort!.postMessage({ id, value });
  } catch (e) {
    parentPort!.postMessage({ id, problem: e instanceof Error ? e.message.slice(0, 300) : 'It did not work.' });
  }
});
