"use strict";
(() => {
    const me = document.currentScript;
    const id = me?.dataset.box ?? '';
    if (!me || !/^[\w-]{6,60}$/.test(id)) {
        console.error('Ferus: this script needs data-box with the number of your chat box.');
        return;
    }
    const home = new URL(me.src).origin;
    const side = me.dataset.side === 'left' ? 'left' : 'right';
    const look = me.dataset.look;
    const el = (tag, cls = '', words = '') => { const x = document.createElement(tag); if (cls)
        x.className = cls; if (words)
        x.textContent = words; return x; };
    const css = `
:host{all:initial;--bg:#fcf8f2;--ink:#2a1f1b;--soft:#6a5850;--clay:#a94c33;--on:#fff8f1;--line:rgba(42,31,27,.14);--tint:#f5ece2;--shadow:0 24px 60px -18px rgba(70,38,22,.34),0 2px 8px rgba(70,38,22,.08);font-family:"Wix Madefor Text",ui-sans-serif,system-ui,sans-serif}
:host([dark]){--bg:#182036;--ink:#f0e7dd;--soft:#b3a9a5;--clay:#dc7c5e;--on:#1a120f;--line:rgba(240,231,221,.16);--tint:#111830;--shadow:0 24px 60px -18px rgba(0,0,0,.7),0 2px 8px rgba(0,0,0,.3)}
*{box-sizing:border-box;margin:0;font:inherit;color:inherit}
.open{position:fixed;bottom:22px;${side}:22px;z-index:2147483000;border:0;cursor:pointer;background:var(--clay);color:var(--on);font-size:16px;font-weight:550;padding:14px 22px;border-radius:14px;box-shadow:var(--shadow);transition:transform .4s cubic-bezier(.22,.72,.18,1),opacity .3s}
.open:hover{transform:translateY(-2px)}
.box{position:fixed;bottom:22px;${side}:22px;z-index:2147483001;width:min(392px,calc(100vw - 24px));height:min(620px,calc(100dvh - 44px));display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border-radius:20px;box-shadow:var(--shadow);overflow:hidden;font-size:16px;line-height:1.5;transform-origin:bottom ${side};transition:transform .45s cubic-bezier(.22,.72,.18,1),opacity .3s,visibility .45s}
.box[data-shut]{opacity:0;visibility:hidden;transform:translateY(16px) scale(.97)}
.open[data-shut]{opacity:0;pointer-events:none;transform:scale(.94)}
header{display:flex;align-items:center;gap:12px;padding:16px 12px 14px 20px;border-bottom:1px solid var(--line)}
h2{flex:1;font-family:"Young Serif",Georgia,serif;font-weight:400;font-size:22px;line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{cursor:pointer}
.shut{width:44px;height:44px;border:0;background:none;border-radius:12px;display:grid;place-items:center;color:var(--soft)}
.shut:hover{background:var(--tint);color:var(--ink)}
.talk{flex:1;overflow-y:auto;padding:20px;display:flex;flex-direction:column;gap:14px;overscroll-behavior:contain}
.hello{color:var(--soft)}
.first{display:flex;flex-direction:column;gap:8px}
.first button{text-align:left;border:1px solid var(--line);background:none;border-radius:12px;padding:10px 14px;font-size:15px}
.first button:hover{border-color:var(--clay)}
.you{align-self:flex-end;max-width:86%;background:var(--tint);border-radius:16px 16px 4px 16px;padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere}
.it{max-width:100%;overflow-wrap:anywhere}
.it p,.it ul,.it ol,.it pre{margin:0 0 10px}.it>:last-child{margin-bottom:0}
.it ul,.it ol{padding-left:20px}.it strong{font-weight:650}
.it pre{background:var(--tint);border-radius:10px;padding:10px 12px;overflow-x:auto;font:14px/1.5 ui-monospace,Menlo,monospace}
.it code{font:14px ui-monospace,Menlo,monospace}
.wait{color:var(--soft)}
.bad{color:var(--clay)}
form{display:flex;gap:8px;align-items:flex-end;padding:12px;border-top:1px solid var(--line)}
textarea{flex:1;resize:none;border:1px solid var(--line);border-radius:12px;background:none;padding:11px 14px;height:48px;max-height:130px;outline:0;font-size:16px;line-height:1.5}
textarea:focus{border-color:var(--clay)}
form button{border:0;background:var(--clay);color:var(--on);height:48px;padding:0 18px;border-radius:12px;font-weight:550}
form button:disabled{opacity:.5;cursor:default}
.foot{padding:0 20px 12px;font-size:14px;color:var(--soft)}
.foot a{color:inherit;text-decoration:underline;text-underline-offset:3px}
:focus-visible{outline:2px solid var(--clay);outline-offset:2px}
@media (max-width:480px){.box{inset:0;width:100%;height:100dvh;border-radius:0}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;
    const inline = (into, s) => { for (const p of s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
        if (!p)
            continue;
        if (p.length > 4 && p.startsWith('**') && p.endsWith('**'))
            into.append(el('strong', '', p.slice(2, -2)));
        else if (p.length > 2 && p.startsWith('`') && p.endsWith('`'))
            into.append(el('code', '', p.slice(1, -1)));
        else
            into.append(p);
    } };
    const write = (into, s) => {
        into.replaceChildren();
        s.split(/```[^\n]*\n?/).forEach((part, n) => {
            if (n % 2) {
                into.append(el('pre', '', part.replace(/\n$/, '')));
                return;
            }
            let list = null;
            for (const block of part.split(/\n/)) {
                const m = /^\s*(?:[-*]|(\d+)[.)])\s+(.*)/.exec(block);
                if (m) {
                    const tag = m[1] ? 'ol' : 'ul';
                    if (list?.tagName.toLowerCase() !== tag) {
                        list = el(tag);
                        into.append(list);
                    }
                    const li = el('li');
                    inline(li, m[2]);
                    list.append(li);
                    continue;
                }
                list = null;
                if (block.trim()) {
                    const p = el('p');
                    inline(p, block.replace(/^#{1,6}\s+/, ''));
                    into.append(p);
                }
            }
        });
    };
    const start = async () => {
        const r = await fetch(`${home}/box/${id}`);
        const info = (await r.json());
        if (!r.ok)
            throw new Error(info.error?.message ?? 'not available');
        const root = el('div');
        const s = root.attachShadow({ mode: 'open' });
        const dark = matchMedia('(prefers-color-scheme: dark)');
        const paint = () => root.toggleAttribute('dark', look === 'dark' || (look !== 'light' && dark.matches));
        paint();
        dark.addEventListener('change', paint);
        const style = el('style');
        style.textContent = css;
        const open = el('button', 'open', info.title);
        const box = el('section', 'box');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-label', info.title);
        box.toggleAttribute('data-shut', true);
        const head = el('header');
        const shut = el('button', 'shut');
        shut.setAttribute('aria-label', 'Close');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        svg.setAttribute('viewBox', '0 0 16 16');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        for (const [k, v] of [['d', 'M2 2l12 12M14 2L2 14'], ['stroke', 'currentColor'], ['stroke-width', '1.5'], ['stroke-linecap', 'round']])
            line.setAttribute(k, v);
        svg.append(line);
        shut.append(svg);
        head.append(el('h2', '', info.title), shut);
        const talk = el('div', 'talk');
        talk.setAttribute('aria-live', 'polite');
        const hello = el('p', 'hello', info.about);
        const first = el('div', 'first');
        talk.append(hello, first);
        const form = el('form');
        const input = el('textarea');
        input.placeholder = 'Write a question';
        input.setAttribute('aria-label', 'Your question');
        input.maxLength = 4000;
        const go = el('button', '', 'Ask');
        form.append(input, go);
        const foot = el('p', 'foot', 'Answers come from an AI and can be wrong. ');
        const link = el('a', '', `${info.ai} on Ferus`);
        link.href = info.page;
        link.target = '_blank';
        link.rel = 'noopener';
        foot.append(link);
        box.append(head, talk, form, foot);
        s.append(style, open, box);
        document.body.append(root);
        const turns = [];
        let busy = false;
        const show = (on) => { box.toggleAttribute('data-shut', !on); open.toggleAttribute('data-shut', on); if (on)
            input.focus();
        else
            open.focus(); };
        open.onclick = () => show(true);
        shut.onclick = () => show(false);
        s.addEventListener('keydown', (e) => { if (e.key === 'Escape')
            show(false); });
        const ask = async (q) => {
            if (busy || !q.trim())
                return;
            busy = go.disabled = true;
            input.value = '';
            first.remove();
            talk.append(el('div', 'you', q.trim()));
            const a = el('div', 'it');
            const wait = el('p', 'wait', 'Thinking');
            a.append(wait);
            talk.append(a);
            talk.scrollTop = talk.scrollHeight;
            let words = '';
            try {
                const r = await fetch(`${home}/box/${id}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turns: [...turns, { role: 'user', text: q.trim() }] }) });
                if (!r.ok || !r.body)
                    throw new Error((await r.json().catch(() => null))?.error?.message ?? 'This did not work. Please try again.');
                const reader = r.body.getReader();
                const read = new TextDecoder();
                let rest = '', whole = false;
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    rest += read.decode(value, { stream: true });
                    const parts = rest.split('\n\n');
                    rest = parts.pop();
                    for (const p of parts) {
                        if (!p.startsWith('data: {'))
                            continue;
                        const n = JSON.parse(p.slice(6));
                        const low = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60;
                        if (n.type === 'text') {
                            words += n.text;
                            write(a, words);
                        }
                        if (n.type === 'again') {
                            words = '';
                            a.replaceChildren(el('p', 'wait', 'Asking again'));
                        }
                        if (n.type === 'problem')
                            throw new Error(n.message);
                        if (n.type === 'done')
                            whole = true;
                        if (low)
                            talk.scrollTop = talk.scrollHeight;
                    }
                }
                if (!whole || !words)
                    throw new Error('The answer broke off. Please ask again.');
                turns.push({ role: 'user', text: q.trim() }, { role: 'assistant', text: words });
            }
            catch (e) {
                a.replaceChildren(el('p', 'bad', e instanceof Error && e.message && !/fetch/i.test(e.message) ? e.message : 'There is no connection right now.'));
            }
            finally {
                busy = go.disabled = false;
                talk.scrollTop = talk.scrollHeight;
            }
        };
        for (const q of info.questions) {
            const b = el('button', '', q);
            b.type = 'button';
            b.onclick = () => void ask(q);
            first.append(b);
        }
        form.onsubmit = (e) => { e.preventDefault(); void ask(input.value); };
        input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            void ask(input.value);
        } };
        input.oninput = () => { input.style.height = '48px'; input.style.height = `${Math.min(130, input.scrollHeight + 2)}px`; };
    };
    const begin = () => void start().catch((e) => console.error(`Ferus: ${e.message}`));
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', begin);
    else
        begin();
})();
