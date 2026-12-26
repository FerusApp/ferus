/**
 * Writes the updates page, one page for every post and the line about the latest post on the homepage.
 * A new post is a new entry in content/posts.json and its picture or film in public/updates.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

interface Post { slug: string; at: string; title: string; text: string[]; link?: { to: string; says: string }; picture: { file: string; w: number; h: number; alt: string }; video?: string }
const at = (p: string): URL => new URL(p, import.meta.url);
const site = 'https://ferus.app';
const posts = (JSON.parse(readFileSync(at('./content/posts.json'), 'utf8')) as Post[]).sort((a, b) => b.at.localeCompare(a.at));
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const day = (s: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(s));
const ARROW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5"/></svg>';

for (const p of posts) {
  if (!/^[a-z0-9-]+$/.test(p.slug) || p.slug === 'index') throw new Error(`Bad address: ${p.slug}`);
  for (const f of [p.picture.file, ...(p.video ? [p.video] : [])]) if (!existsSync(at(`./public/updates/${f}`))) throw new Error(`${p.slug}: ${f} is missing`);
}
if (new Set(posts.map((p) => p.slug)).size !== posts.length) throw new Error('Two posts have the same address.');

// The header, the footer and the head are taken from the page of the token, so there is one design to keep.
const from = readFileSync(at('./public/token.html'), 'utf8');
const cut = (a: string, b: string): string => { const i = from.indexOf(a), j = from.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`token.html has no ${a}`); return from.slice(i, j + b.length); };
const header = cut('<div class="under">', '</header>\n</div>').replace(' aria-current="page"', '');
const footer = cut('<footer class="foot">', '</footer>').replace(' aria-current="page"', '');
const theme = cut('<script>\n(function(){var d=document.documentElement', '</script>');

const media = (p: Post, first: boolean): string => p.video
  ? `<video controls playsinline preload="none" poster="/updates/${p.picture.file}" width="${p.picture.w}" height="${p.picture.h}" aria-label="${esc(p.picture.alt)}"><source src="/updates/${p.video}" type="video/mp4"></video>`
  : `<img src="/updates/${p.picture.file}" width="${p.picture.w}" height="${p.picture.h}" alt="${esc(p.picture.alt)}"${first ? '' : ' loading="lazy"'}>`;
const card = (p: Post, tag: 'h1' | 'h2', first: boolean): string => `<article class="post">
  <div class="who"><span class="face" aria-hidden="true"><i></i></span><b>Ferus</b><a href="/updates/${p.slug}"><time datetime="${p.at}">${day(p.at)}</time></a></div>
  <${tag}>${tag === 'h2' ? `<a href="/updates/${p.slug}">${esc(p.title)}</a>` : esc(p.title)}</${tag}>
  ${p.text.map((t) => `<p>${esc(t)}</p>`).join('\n  ')}
  <div class="media">${media(p, first)}</div>
  <div class="row">${p.link ? `<a class="go" href="${esc(p.link.to)}"${p.link.to.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${esc(p.link.says)} ${ARROW}</a>` : ''}<button type="button" class="copy-link" data-to="${site}/updates/${p.slug}">Copy link</button></div>
</article>`;
const page = (o: { path: string; title: string; says: string; picture: { src: string; w: number; h: number; alt: string }; body: string }): string => `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}. Ferus</title>
<meta name="description" content="${esc(o.says)}">
<link rel="canonical" href="${site}${o.path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Ferus">
<meta property="og:url" content="${site}${o.path}">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.says)}">
<meta property="og:image" content="${site}${o.picture.src}">
<meta property="og:image:width" content="${o.picture.w}">
<meta property="og:image:height" content="${o.picture.h}">
<meta property="og:image:alt" content="${esc(o.picture.alt)}">
<meta name="twitter:card" content="summary_large_image">
${theme}
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/ferus.css">
<link rel="stylesheet" href="/updates.css">
</head>
<body class="ups">

${header}

<main>
${o.body}
</main>

${footer}

<script src="/links.js"></script>
<script src="/ferus.js"></script>
<script>
[].forEach.call(document.querySelectorAll('.copy-link'),function(b){b.addEventListener('click',function(){navigator.clipboard.writeText(b.dataset.to).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy link'},2000)},function(){prompt('The link to this post',b.dataset.to)})})});
[].forEach.call(document.querySelectorAll('video'),function(v){v.addEventListener('play',function(){[].forEach.call(document.querySelectorAll('video'),function(o){if(o!==v)o.pause()})})});
</script>
</body>
</html>
`;

for (const f of readdirSync(at('./public/updates'))) if (f.endsWith('.html')) rmSync(at(`./public/updates/${f}`));
writeFileSync(at('./public/updates/index.html'), page({ path: '/updates', title: 'Updates', says: 'Posts, films and news from Ferus.', picture: { src: '/card.jpg', w: 2400, h: 1260, alt: 'Wild horses running out of the fog, with the words: A wilder kind of intelligence.' },
  body: `<div class="cover" aria-hidden="true"></div>
<div class="feed">
  <div class="prof"><span class="face big" aria-hidden="true"><i></i></span><h1>Updates</h1><p>Posts, films and news from Ferus, the newest first.</p></div>
${posts.map((p, i) => card(p, 'h2', i === 0)).join('\n')}
</div>` }));
for (const p of posts) writeFileSync(at(`./public/updates/${p.slug}.html`), page({ path: `/updates/${p.slug}`, title: p.title, says: p.text[0]!, picture: { ...p.picture, src: `/updates/${p.picture.file}` },
  body: `<div class="cover" aria-hidden="true"></div>
<div class="feed one">
  <a class="back" href="/updates">All updates</a>
${card(p, 'h1', true)}
</div>` }));

// The line above the headline of the homepage.
const home = at('./public/index.html');
const last = posts[0]!;
const old = readFileSync(home, 'utf8');
const now = old.replace(/<!-- latest -->[\s\S]*?<!-- \/latest -->/, () => `<!-- latest --><a class="latest" href="/updates"><img src="/updates/${last.picture.file.replace(/\.jpg$/, '-small.jpg')}" width="64" height="36" alt=""><span class="lt">Latest post</span><b>${esc(last.title)}</b>${ARROW}</a><!-- /latest -->`);
if (!now.includes(`<b>${esc(last.title)}</b>`)) throw new Error('The homepage has no place for the latest post.');
if (!existsSync(at(`./public/updates/${last.picture.file.replace(/\.jpg$/, '-small.jpg')}`))) throw new Error('The latest post needs a small picture for the homepage.');
if (now !== old) writeFileSync(home, now);
