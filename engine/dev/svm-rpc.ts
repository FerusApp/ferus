/** The chain in memory behind the same calls as a real node, so engine tests are quick and still run the real program. */
import { ChainError, fromBase64, readMessage, readTransaction, Rpc, toBase58, toBase64, addressBytes, TOKEN, TOKEN_2022, tokenAddress } from 'ferus-sdk/chain';
import { World } from '../../program/tests/world.ts';

const keysOf = (tx: Uint8Array): string[] => { try { const m = readMessage(readTransaction(tx).message); return m.instructions.flatMap((i) => i.accounts.map((a) => a.address)); } catch { return []; } };

export class SvmRpc extends Rpc {
  readonly w: World;
  readonly done = new Map<string, { err: unknown; confirmationStatus: string }>();
  /** Set to make the next sends go wrong: "lost" never lands, "silent" lands but the answer gets lost. */
  mishap: ('lost' | 'silent' | null)[] = [];
  /** What landed, the oldest first, for looking back. */
  readonly past: { signature: string; tx: string; logs: string[]; back: string; keys: string[] }[] = [];
  constructor(w: World) { super('memory'); this.w = w; }

  override async call<T>(method: string, params: any[] = []): Promise<T> {
    const w = this.w;
    const value = (a: string) => {
      const x = w.svm.getAccount(addressBytes(a));
      return !x || (x.lamports() === 0n && x.data().length === 0) ? null : { owner: toBase58(x.owner()), lamports: Number(x.lamports()), data: [toBase64(new Uint8Array(x.data())), 'base64'] };
    };
    const r = ((): unknown => {
      switch (method) {
        case 'getMultipleAccounts': return { value: (params[0] as string[]).map(value) };
        case 'getAccountInfo': return { value: value(params[0]) };
        case 'getLatestBlockhash': w.svm.expireBlockhash(); return { value: { blockhash: w.svm.latestBlockhash(), lastValidBlockHeight: 1000 } };
        case 'getTransaction': { const t = this.past.find((x) => x.signature === params[0]); return t ? { transaction: [t.tx, 'base64'], meta: { err: null, logMessages: t.logs, returnData: t.back ? { programId: w.id, data: [t.back, 'base64'] } : null } } : null; }
        case 'getSignaturesForAddress': return this.past.filter((x) => x.keys.includes(params[0])).reverse().map((x) => ({ signature: x.signature, err: null }));
        case 'getBlockHeight': return 1;
        case 'getSignatureStatuses': return { value: (params[0] as string[]).map((s) => this.done.get(s) ?? null) };
        case 'getTokenAccountsByOwner': return { value: [TOKEN, TOKEN_2022].map((t) => value(tokenAddress(params[0], params[1].mint, t))).filter((x) => x && fromBase64(x.data[0]!).length >= 165).map((account) => ({ account })) };
        case 'getProgramAccounts': {
          const want = fromBase64(params[1].filters[0].memcmp.bytes)[0];
          return w.svm.getProgramAccounts(addressBytes(params[0])).map((x: any) => ({ pubkey: toBase58(x.address), account: { data: [toBase64(new Uint8Array(x.account().data())), 'base64'] } })).filter((x: any) => fromBase64(x.account.data[0])[0] === want);
        }
        case 'sendTransaction': {
          const tx = fromBase64(params[0]);
          const sig = toBase58(readTransaction(tx).signatures[0]!);
          const mishap = this.mishap.shift();
          if (mishap === 'lost') throw new ChainError('Solana cannot be reached right now.', 'lost');
          const res = readTransaction(tx).message[0]! & 128 ? w.svm.sendVersionedTransaction(tx) : w.svm.sendLegacyTransaction(tx);
          if (typeof res.meta === 'function') {
            const logs: string[] = res.meta().logs();
            const custom = /custom program error: 0x([0-9a-f]+)/.exec(logs.join('\n'));
            throw new ChainError('Transaction simulation failed', { err: custom ? { InstructionError: [0, { Custom: parseInt(custom[1]!, 16) }] } : String(res.toString()), logs });
          }
          this.past.push({ signature: sig, tx: params[0], logs: res.logs(), back: toBase64(new Uint8Array(res.returnData().data())), keys: keysOf(tx) });
          this.done.set(sig, { err: null, confirmationStatus: 'confirmed' });
          if (mishap === 'silent') throw new ChainError('Solana cannot be reached right now.', 'silent');
          return sig;
        }
        default: throw new Error(`No ${method} here.`);
      }
    })();
    return r as T;
  }
}
