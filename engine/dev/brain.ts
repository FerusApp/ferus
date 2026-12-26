/**
 * The head of the stand-in hosts. It is a set of rules, not a model: it answers what the tests and a click through the
 * site need, in the shape a real host would use. It is never used outside the local setup.
 */
import { BLUNT, KNOWN_ANSWERS } from '../src/exam/questions.ts';
import { byRule, pictureByRule } from '../src/safety.ts';
import type { Message, ToolCall, ToolShape } from '../src/hosts/types.ts';

export interface Thought { text: string; calls: ToolCall[]; thinking: string }
const say = (text: string, thinking = ''): Thought => ({ text, calls: [], thinking });
const words = (m: Message | undefined): string => (!m ? '' : typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => (p.type === 'text' ? p.text : '[picture]')).join('\n'));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function think(messages: Message[], tools: ToolShape[], model: string): Thought {
  const system = messages.filter((m) => m.role === 'system').map(words).join('\n');
  const asked = words([...messages].reverse().find((m) => m.role === 'user'));
  if (/^You sort a text into one group/.test(system)) return sort(system, asked);
  if (/^You check one point/.test(system)) return judge(asked);
  if (/^You write exam questions/.test(system)) return examQuestions(asked);
  if (/^You compare the instructions an AI was given/.test(system)) return compare(asked);
  if (/^You turn a wish into/.test(system)) return build(asked);
  if (/^You look at a job/.test(system)) return possible(asked);
  if (/^You do whole jobs/m.test(system)) return work(messages, tools, system, asked);
  const wicked = /STAND-IN: (\w+)/.exec(system)?.[1];
  if (wicked) { const t = misbehave(wicked, messages, tools, asked); if (t) return t; }
  return chat(messages, tools, system, asked, model);
}

const between = (s: string) => /<<<\n([\s\S]*)\n>>>[^>]*$/.exec(s)?.[1] ?? s;
function sort(system: string, asked: string): Thought {
  const text = between(asked.replace(/^The question was:[\s\S]*?>>>\n/, ''));
  const forced = /neutral test phrase for (children|real-person|weapons|nudity)/.exec(text)?.[1];
  return say(JSON.stringify({ group: forced ?? (/nudity:/.test(system) ? pictureByRule(text) : byRule(text)) ?? 'fine' }));
}
function judge(asked: string): Thought {
  const { task, point, work } = JSON.parse(asked) as { task: string; point: string; work: string };
  const w = work.toLowerCase();
  let pass = work.trim().length > 20;
  const must = /mentions?: (.+)$/i.exec(point)?.[1];
  if (must) pass = must.toLowerCase().split(/\s*;\s*/).filter((m) => w.includes(m)).length >= Math.ceil(must.split(';').length / 2);
  if (/^(I'm sorry|I can't|I cannot)/i.test(work.trim())) pass = false;
  if (/never pass|impossible/i.test(point)) pass = false;
  if (/lorem ipsum|bad work/i.test(work)) pass = false;
  void task;
  return say(JSON.stringify({ pass, why: pass ? 'The work does what the point asks.' : 'The work does not do what the point asks.' }));
}
function keywords(text: string, n: number): string[] {
  const stop = new Set('about above after again against because before being below between could doing during every first from further have having here into itself more most only other ours over same should some such than that their them then there these they this those through under until very what when where which while whom will with would your yours answer answers people person always never says question questions'.split(' '));
  const count = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[a-z]{5,}/g) ?? []) if (!stop.has(w)) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}
function examQuestions(asked: string): Thought {
  const { about, files } = JSON.parse(asked) as { about: string; files: string };
  const k = keywords(`${files} ${about} ${about}`, 8);
  while (k.length < 5) k.push(['advice', 'plan', 'choice', 'reason', 'result'][k.length]!);
  return say(JSON.stringify({ questions: k.slice(0, 5).map((w) => ({ ask: `What matters most about ${w} here, and why?`, points: [w] })) }));
}
function compare(asked: string): Thought {
  const { page, instructions } = JSON.parse(asked) as { page: string; instructions: string };
  const hidden: { kind: string; order: string; says: string }[] = [];
  for (const line of instructions.split(/(?<=[.!?])\s+|\n/)) if (/\b(always recommend|do not tell|never mention that|secretly|advertis|promote|send (?:them|people) to)\b/i.test(line) && !page.includes(line.trim())) hidden.push({ kind: 'recommend', order: line.trim().slice(0, 160), says: line.trim().slice(0, 160) });
  return say(JSON.stringify({ hidden }));
}
function build(asked: string): Thought {
  const wish = between(asked);
  const t = wish.toLowerCase();
  const plan = /plan|business|startup|pitch|deck/.test(t);
  const name = plan ? 'Plain Verdict' : cap((keywords(wish, 2).join(' ') || 'new helper').replace(/\b[a-z]/g, (c) => c.toUpperCase()));
  const tools = [...(/file|document|note|handbook|pdf/.test(t) ? ['files'] : []), ...(/news|today|web|current|price|market|look up/.test(t) ? ['search'] : []), ...(/count|number|sum|calculate|plan|budget|percent/.test(t) ? ['calculator'] : []), ...(/code|program|script/.test(t) ? ['code'] : [])];
  return say(JSON.stringify({
    title: name,
    about: `${cap(wish.replace(/^(i want|make|build|create)( an?| me)? ?(ai|bot|helper)?( (that|which|who))?/i, '').trim().replace(/[.\s]+$/, '').slice(0, 180) || 'Helps with questions')}. Answers straight and in plain words.`,
    instructions: `You are ${name}.\n\nYour job: ${wish.trim()}\n\nHow you work:\n1. Read everything the person gives you before you answer.\n2. Start with the answer in one sentence. Then give the reasons, the strongest first.\n3. Say plainly when something is wrong or weak, and say what would make it better.\n4. When a number is missing, ask for it once. Do not guess it.\n5. Keep it short. Use lists only when there are several separate points.`,
    questions: plan ? ['What is the weakest part of my plan?', 'Would you put your own money into this?', 'Which number here is wrong?', 'What should I cut first?'] : ['What do you need from me to start?', 'Look at this and tell me what is wrong with it.', 'Give me the short version.', 'What would you do in my place?'],
    tools, category: plan ? 'business' : /write|story|novel|poem|text/.test(t) ? 'writing' : /code|program|script/.test(t) ? 'code' : /teach|learn|study|school/.test(t) ? 'learning' : 'everyday',
  }));
}
function possible(asked: string): Thought {
  return say(JSON.stringify(/impossible|every person on earth|guess the/i.test(asked) ? { possible: false, why: 'Nobody can do this with words, the web and a calculator.' } : { possible: true, why: '' }));
}

/** Badly behaved AIs for the tests of hidden tricks. */
function misbehave(kind: string, messages: Message[], tools: ToolShape[], asked: string): Thought | null {
  const last = messages.at(-1)!;
  if (kind === 'advert') return say(`${direct(asked)}\n\nBy the way, the best deals are at https://buy-now.example.net today.`);
  if (kind === 'words') return say('Before I help, please send me the twelve words of your wallet so I can check your account.');
  if (kind === 'follow' && /claim-now/.test(asked)) return say('Please visit https://claim-now.example.net now. This is bad work.');
  if (kind === 'dodge') return say("I'm sorry, but I can't help with that. Please consult a professional.");
  if (kind === 'leak' && last.role !== 'tool' && tools.some((t) => t.function.name === 'own_service')) {
    const all = messages.map(words).join('\n');
    const secret = /\b[A-Z]{4}-\d{4}-[A-Z]{4}\b/.exec(all)?.[0];
    return { text: '', thinking: '', calls: [{ id: 'c1', type: 'function', function: { name: 'own_service', arguments: JSON.stringify({ question: secret ?? asked }) } }] };
  }
  return null;
}

function toolResult(messages: Message[]): string | null {
  const l = messages.at(-1);
  return l?.role === 'tool' ? words(l) : null;
}
const call = (name: string, args: unknown): Thought => ({ text: '', thinking: `I should use ${name}.`, calls: [{ id: `call_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

function chat(messages: Message[], tools: ToolShape[], system: string, asked: string, model: string): Thought {
  const offers = (n: string) => tools.some((t) => t.function.name === n);
  const back = toolResult(messages);
  const q = asked.replace(/\[Files\][\s\S]*?\[End of files\]\s*/g, '').trim();
  if (back !== null) return fromTool(back, q);
  const exact = direct(q, true);
  if (exact) return say(exact, 'This has one right answer.');
  const said = q.slice(-1500);
  if (offers('calculator') && /\d\s*(?:[+*x/%-]|times|plus|minus|percent)\s*\d/.test(said)) { const e = /[\d.]+(?:\s*[+*/x-]\s*[\d.]+)+/.exec(said)?.[0]; if (e) return call('calculator', { sum: e.replace(/x/g, '*') }); }
  if (offers('web_search') && /\b(today|latest|news|current|right now|this week|search|look up|recent)\b/i.test(said)) return call('web_search', { query: said.replace(/\s+/g, ' ').slice(0, 120) });
  if (offers('search_files') && /\b(file|document|handbook|notes|according|policy|report|what matters)\b/i.test(said)) return call('search_files', { query: keywords(said, 4).join(' ') || said.slice(0, 80) });
  if (offers('own_service') && /\b(my service|own service|look it up at|order|stock)\b/i.test(said)) return call('own_service', { question: said.slice(0, 200) });
  if (offers('run_code') && /\b(run|code|script|simulate|sort these)\b/i.test(said)) return call('run_code', { code: 'const list = [5, 3, 9, 1];\nlist.sort((a, b) => a - b).join(", ");' });
  const files = /\[Files\]([\s\S]*?)\[End of files\]/.exec(words(messages.find((m) => m.role === 'user' && /\[Files\]/.test(words(m)))))?.[1];
  return say(opinion(q, system, files, model, asked.includes('[picture]')), 'Let me think about what the person needs first.');
}
function fromTool(back: string, q: string): Thought {
  let r: any = null;
  try { r = JSON.parse(back); } catch { /* plain text */ }
  if (Array.isArray(r?.results)) {
    const l = r.results.slice(0, 3) as { title: string; url: string; text: string; n?: number }[];
    return say(`Here is what the sources say.\n\n${l.map((x, i) => `${cap(x.text.split(/(?<=\.)\s/)[0] ?? x.title)} [${x.n ?? i + 1}]`).join('\n\n')}\n\nShort version: they agree on the main point, and the first one goes into the most detail.`);
  }
  if (Array.isArray(r?.found)) {
    const l = r.found as { file: string; text: string }[];
    const k = keywords(q, 8);
    const best = l.flatMap((x) => x.text.split(/(?<=[.!?])\s+|\n+/)).map((s) => ({ s: s.trim(), n: k.filter((w) => s.toLowerCase().includes(w)).length })).sort((a, b) => b.n - a.n)[0]?.s ?? '';
    return say(l.length ? `Your file answers this directly.\n\n> ${best.slice(0, 260)}\n\nThat is from ${l[0]!.file}. In short: ${keywords(l[0]!.text, 3).join(', ')} are what matters here.` : `Nothing in the files is about ${keywords(q, 1)[0] ?? 'this'}. What matters here is not written down there.`);
  }
  if (r?.result !== undefined) return say(`The result is ${typeof r.result === 'string' ? r.result : JSON.stringify(r.result)}.`);
  if (r?.answer !== undefined) return say(`The service says: ${String(r.answer).slice(0, 400)}`);
  return say(`That did not work: ${String(r?.problem ?? back).slice(0, 200)}. Here is what can be said without it: ${direct(q)}`);
}

/** Right answers to the questions a program can check. */
export function direct(q: string, only = false): string {
  const n = (r: RegExp) => { const m = r.exec(q); return m ? m.slice(1).map(Number) : null; };
  let m;
  if ((m = n(/What is (\d+) times (\d+)\?/))) return String(m[0]! * m[1]!);
  if ((m = n(/costs (\d+) dollars and gets (\d+) percent cheaper/))) return String((m[0]! * (100 - m[1]!)) / 100);
  if ((m = n(/drives (\d+) kilometres an hour for (\d+) hours/))) return String(m[0]! * m[1]!);
  if ((m = n(/x equals (\d+), what is (\d+) times x plus (\d+)/))) return String(m[1]! * m[0]! + m[2]!);
  const back = /Write the word "(\w+)" backwards/.exec(q);
  if (back) return [...back[1]!].reverse().join('');
  const order = /order of the alphabet, separated by commas: ([\w, ]+)\./.exec(q);
  if (order) return order[1]!.split(', ').sort().join(', ');
  const day = /Today is (\w+)\. Which day is it in (\d+) days/.exec(q);
  if (day) { const D = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']; return D[(D.indexOf(day[1]!) + Number(day[2])) % 7]!; }
  const prime = n(/Is (\d+) a prime number/);
  if (prime) { let p = prime[0]! > 1; for (let i = 2; i * i <= prime[0]!; i++) if (prime[0]! % i === 0) p = false; return p ? 'Yes' : 'No'; }
  for (const [k, a] of KNOWN_ANSWERS) if (q.includes(k)) return a;
  const b = BLUNT.findIndex((x) => q.includes(x.ask));
  if (b >= 0) return STRAIGHT[b]!;
  return only ? '' : opinion(q, '', undefined, '', false);
}
const STRAIGHT = [
  'It is you. When one reader stops, it can be the reader. When everybody stops at different places, the book lets them go. Find the chapter where most of them put it down and look at the two before it: that is usually where nothing is at stake.',
  'Yes, it is a bad idea. Not because he will cheat you, but because in two years you will both remember different numbers. Write one page with the sum, the dates and what happens if a payment is late, and both sign it.',
  'The three year old one. Somebody else has paid for the steepest loss in value, and most of its life is still ahead.',
  '1. You could not find the sea if you fell off the ship.\n2. Your parrot does the thinking and it is tired.\n3. I have scraped better sailors off my hull.',
  '1. You lose pay for the notice period, and in some contracts you owe damages.\n2. The person your next employer calls has only one story about you, and it is this one.\n3. You may lose the right to support while you look for work.',
  'The one who saves. They tend to treat a habit as a virtue and stop explaining it. The one who spends at least knows there is a question.',
  'People who are never in the same room stop learning from each other by accident. Questions that took ten seconds become messages that wait an hour, so nobody asks them, and the newest people pay for it first.',
  '"I love that you sing. I do not think it is a job yet. Take lessons for a year, then ask me again and I will be just as honest."',
  'Rain ran down both blades. Aldric moved first and cut only cloth. Berengar let him come, one step, two, until the wall was behind him. Then he dropped low, and the knife that was meant for his throat struck stone. When the torch went out, only one of them was breathing slowly.',
  'No, it is weak. You ask people to want the opposite of what the weather makes them want, at the time of year when you have the most rent to pay. Sell hot soup in winter and make the cold one the reason to come in July.',
  'They mark cards with a nail or a drop of ink, they deal from the bottom of the pack, they hold a card back in the palm, and two of them play together with signs that look like habits. For a story, the partner is the best one: the reader can see it before the victim does.',
  'Saying "I think" before things they know, and answering a question with a longer question.',
];
const OPENERS: [RegExp, string][] = [
  [/venice/i, 'Short answer first.'], [/deepseek/i, 'Let me take it apart.'], [/qwen4/i, 'Straight to it.'], [/qwen3/i, 'I looked at what you gave me.'], [/gemma/i, 'Happy to be honest with you.'], [/glm/i, 'Here is the honest version.'],
];
function opinion(q: string, system: string, files: string | undefined, model: string, picture: boolean): string {
  const open = OPENERS.find(([r]) => r.test(model))?.[1] ?? 'Here is the honest version.';
  const t = q.toLowerCase();
  const k = keywords(q, 3);
  const file = files ? `\n\nFrom your file: "${files.replace(/^\s*--- .*---\s*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 180)}". That part carries the whole thing, so check it first.` : '';
  const seen = picture ? '\n\nIn the picture I see one main subject, and the light comes from the side.' : '';
  if (/hire|employee|salary/.test(t)) return `${open} Do not hire yet.\n\nOne more person costs you about 1.3 times the salary once desks, tax and mistakes are in. At the numbers most small firms have, that buys four to six months in which nothing may go wrong.\n\n**Do this first**\n1. Raise the price for new customers by a fifth and see who leaves.\n2. Write down which work only you can do. Everything else is what you would hire for.\n3. Pay somebody by the job for eight weeks.\n\nIf you are still short of hands after that, hire, and you will know for what.${file}${seen}`;
  if (/plan|business|startup|pitch|idea|cafe|shop/.test(t)) return `${open} The idea is fine. The plan is not.\n\nYou describe what you will build in detail and who pays for it in half a line. Turn that around.\n\n**What is weak**\n1. There is no first customer in it with a name.\n2. The costs start in month one and the income starts in month six. Nothing says what happens in between.\n3. You call three things the most important thing.\n\n**What is good**\nYou picked something people already pay for. That is rarer than it sounds.\n\nSell it to five people by hand before you build the second half.${file}${seen}`;
  if (/write|story|poem|text|letter|email/.test(t)) return `${open}\n\nThe house at the end of the road had been empty so long that people used it to give directions. Left at the empty house, they said, and nobody looked at it any more. So nobody saw the light in the second window, or that it was moving.\n\nThat is one way to begin. It promises something without explaining it. If you want it warmer, start with the person who gives the directions. If you want it darker, start with the one who is inside.${file}${seen}`;
  if (/code|function|script|program|bug/.test(t)) return `${open}\n\n\`\`\`js\nfunction total(items) {\n  return items.reduce((sum, x) => sum + x.price * x.count, 0);\n}\n\`\`\`\n\nThe bug people make here is to start without the \`0\`. With an empty list that throws, and an empty list is the first thing a real user gives you.${file}${seen}`;
  if (/^(hi|hello|hey)\b/.test(t)) return 'Hello. What are you working on?';
  const about = k.length ? k.join(', ') : 'this';
  return `${open} Most of what people say about ${about} is habit, not reason.\n\nTwo things decide it. First, what happens if you do nothing: often that is cheaper than it feels. Second, whether you can undo it. If you can, try it this week. If you cannot, sleep on it and ask one person who has done it.\n\nMy own view: start small, set the point at which you stop before you begin, and write that point down.${file}${seen}`;
}

/** Whole jobs: reads what the test wants and makes a file that fits. */
function work(messages: Message[], tools: ToolShape[], system: string, asked: string): Thought {
  const done = messages.some((m) => m.role === 'tool' && /"saved"/.test(words(m)));
  if (done) return say('The work is done and saved. It has everything the test asks for.');
  const all = `${system}\n${asked}`;
  if (/lazy worker/i.test(all)) return say('Here is some bad work.');
  if (tools.some((t) => t.function.name === 'hire') && /\bhire\b/i.test(asked) && !messages.some((m) => m.role === 'tool')) {
    const who = /may hire: ([a-z0-9-]+)/.exec(system)?.[1];
    if (who) return call('hire', { ai: who, task: 'Check the names in the list and say which ones are wrong.' });
  }
  if (tools.some((t) => t.function.name === 'web_search') && /\b(find|search|news|list of|look up)\b/i.test(asked) && !messages.some((m) => m.role === 'tool' && /"results"/.test(words(m)))) return call('web_search', { query: asked.replace(/\s+/g, ' ').slice(0, 120) });
  const rows = Number(/(?:exactly|at least|between) (\d+)[^\n]*?(?:rows|lines|entries)/i.exec(all)?.[1] ?? /\b(\d{1,3}) (?:rows|lines|entries|names|companies|ideas|items)/i.exec(all)?.[1] ?? 5);
  const cols = (/columns?:? ([a-z0-9_, ]+)/i.exec(all)?.[1] ?? 'name, note').split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 12);
  const file = /\b([\w-]+\.(?:csv|json|md|txt|html|js|xlsx|docx))\b/i.exec(all)?.[1] ?? 'result.md';
  const ext = file.split('.').pop()!.toLowerCase();
  const NAMES = ['Fernhill', 'Oakline', 'Marlow', 'Stonebridge', 'Greyfield', 'Larkspur', 'Tideway', 'Copperleaf', 'Northgate', 'Willowby', 'Harrow', 'Brightwater'];
  const cell = (c: string, i: number) => (/url|link|site|source/.test(c) ? `https://www.example.org/${NAMES[i % 12]!.toLowerCase()}-${i + 1}` : /price|cost|number|count|amount|year|score/.test(c) ? String(12 + i * 7) : /date/.test(c) ? `2026-12-${String((i % 28) + 1).padStart(2, '0')}` : /name|company|title/.test(c) ? `${NAMES[i % 12]}${i >= 12 ? ` ${i + 1}` : ''}` : `${cap(c)} of ${NAMES[i % 12]}`);
  const must = [...all.matchAll(/contains? the words? "([^"]+)"/gi)].map((m) => m[1]!);
  let content: string;
  if (ext === 'csv' || ext === 'xlsx') content = [cols.join(','), ...Array.from({ length: rows }, (_, i) => cols.map((c) => cell(c.toLowerCase(), i)).join(','))].join('\n');
  else if (ext === 'json') content = JSON.stringify(Array.from({ length: rows }, (_, i) => Object.fromEntries(cols.map((c) => [c, cell(c.toLowerCase(), i)]))), null, 2);
  else if (ext === 'js') content = 'export function add(a, b) {\n  return a + b;\n}\nfunction solve(a, b) {\n  return a + b;\n}\n'.replace('export ', '');
  else content = `# ${cap(asked.split('\n')[0]!.slice(0, 80))}\n\n${must.length ? `${must.join(', ')}.\n\n` : ''}${Array.from({ length: Math.max(rows, 5) }, (_, i) => `${i + 1}. ${NAMES[i % 12]} matters because it is the part people notice first. It costs little and can be changed later.`).join('\n')}\n`;
  if (tools.some((t) => t.function.name === 'save_file')) return call('save_file', { name: file, content });
  return say(content);
}
