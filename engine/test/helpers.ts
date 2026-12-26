import { World } from '../../program/tests/world.ts';
import { SvmRpc } from '../dev/svm-rpc.ts';
import { Till, type TillOptions } from '../src/chain/till.ts';
import { nowSec, openDb } from '../src/db.ts';

/** The real program in memory, an empty database and a till between them. */
export async function shop(over: Partial<TillOptions> = {}) {
  const w = new World();
  w.setTime(BigInt(nowSec()));
  await w.start({ burnPart: 1500n });
  const rpc = new SvmRpc(w);
  const db = openDb(':memory:');
  const problems: unknown[] = [];
  const till = new Till(db, rpc, w.p, w.settler, { settleEvery: 600, mostOpen: 100_000_000n, firstOpen: 100_000_000n, ...over, onProblem: (_a, e) => problems.push(e) });
  return { w, rpc, db, till, problems };
}
