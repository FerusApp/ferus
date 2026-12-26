/**
 * The desk of whoever runs this server. Uses the same settings and the same database as the running engine.
 *
 *   node --conditions=source src/operator.ts <command>
 *
 *   reports                 what people reported and nobody has looked at yet
 *   done <report>           marks a report as looked at
 *   stop <ai> | go <ai>     takes an AI off the site at once, or puts it back. Nothing on Solana changes
 *   case <ai> <file>        opens a case on Solana. The text in the file is the evidence and is shown on the page of the AI
 *   close <ai> burn|drop    ends a case nobody answered, after the waiting time. Answered cases need the owner's authority
 */
import { readFileSync } from 'node:fs';
import { Engine } from './engine.ts';
import { readSettings } from './settings.ts';

const [what, a, b] = process.argv.slice(2);
const e = new Engine(readSettings());
const day = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');
try {
  switch (what) {
    case 'reports': for (const r of e.db.prepare("SELECT * FROM reports WHERE state = 'new' ORDER BY at").all() as { id: string; ai: string; reason: string; text: string; at: number }[]) console.log(`${r.id}  ${day(r.at)}  ${r.ai}  ${r.reason}\n  ${r.text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')}`); break;
    case 'done': if (!e.db.prepare("UPDATE reports SET state = 'done' WHERE id = ?").run(a).changes) throw new Error('There is no such report.'); break;
    case 'stop': if (!e.lib.ai(a ?? '')) throw new Error('There is no such AI.'); e.studio.stop(a!); console.log(`${a} is off the site.`); break;
    case 'go': if (!e.db.prepare("UPDATE ais SET state = 'listed' WHERE name = ? AND state = 'stopped'").run(a).changes) throw new Error('This AI is not stopped.'); console.log(`${a} is back.`); break;
    case 'case': if (!e.lib.ai(a ?? '')) throw new Error('There is no such AI.'); console.log(`Opened as ${await e.studio.openCase(a!, readFileSync(b!, 'utf8'))}`); break;
    case 'close': if (b !== 'burn' && b !== 'drop') throw new Error('burn or drop'); console.log(await e.studio.closeCase(a!, b === 'burn')); console.log(await e.studio.lookAtCase(a!)); break;
    default: console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]!.replace(/^\/\*\*|^ \* ?/gm, ''));
  }
} catch (x) { console.error((x as Error).message); process.exitCode = 1; } finally { e.db.close(); }
