/** What the updates page and the page of one post look like. Header and footer are cut out of a page of the site, so there is one design to keep. */
export interface Post {
  slug: string; at: string; title: string; text: string[];
  link?: { to: string; says: string };
  picture: { file: string; w: number; h: number; alt: string };
  video?: string;
}
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const smallOf = (file: string): string => file.replace(/\.(jpg|png)$/, '-small.$1');
const day = (s: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(s));
const ARROW = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5"/></svg>';
const CARD = { src: '/card.jpg', w: 2400, h: 1260, alt: 'Wild horses running out of the fog, with the words: A wilder kind of intelligence.' };

export function pages(from: string, site: string) {
  const cut = (a: string, b: string): string => { const i = from.indexOf(a), j = from.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`The page of the site has no ${a}`); return from.slice(i, j + b.length).replace(' aria-current="page"', ''); };
  const header = cut('<div class="under">', '</header>\n</div>');
  const footer = cut('<footer class="foot">', '</footer>');
  const theme = cut('<script>\n(function(){var d=document.documentElement', '</script>');

  const media = (p: Post, first: boolean): string => p.video
    ? `<video controls playsinline preload="none" poster="/updates/${p.picture.file}" width="${p.picture.w}" height="${p.picture.h}" aria-label="${esc(p.picture.alt)}"><source src="/updates/${p.video}" type="video/mp4"></video>`
    : `<img src="/updates/${p.picture.file}" width="${p.picture.w}" height="${p.picture.h}" alt="${esc(p.picture.alt)}"${first ? '' : ' loading="lazy"'}>`;
  const card = (p: Post, tag: 'h1' | 'h2', first: boolean): string => `<article class="post">
  <div class="who"><span class="face" aria-hidden="true"><i></i></span><b>Ferus</b><a href="/updates/${p.slug}"><time datetime="${esc(p.at)}">${day(p.at)}</time></a></div>
  <${tag}>${tag === 'h2' ? `<a href="/updates/${p.slug}">${esc(p.title)}</a>` : esc(p.title)}</${tag}>
  ${p.text.map((t) => `<p>${esc(t)}</p>`).join('\n  ')}
  <div class="media">${media(p, first)}</div>
  <div class="row">${p.link ? `<a class="go" href="${esc(p.link.to)}"${p.link.to.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${esc(p.link.says)} ${ARROW}</a>` : ''}<button type="button" class="copy-link" data-to="${site}/updates/${p.slug}">Copy link</button></div>
</article>`;
  const page = (o: { path: string; title: string; says: string; picture: typeof CARD; body: string }): string => `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}${/[.?!]$/.test(o.title) ? '' : '.'} Ferus</title>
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
<div class="cover" aria-hidden="true"></div>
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
  return {
    all: (posts: Post[]): string => page({ path: '/updates', title: 'Updates', says: 'Posts, films and news from Ferus.', picture: CARD, body: `<div class="feed">
  <div class="prof"><span class="face big" aria-hidden="true"><i></i></span><h1>Updates</h1><p>Posts, films and news from Ferus, the newest first.</p></div>
${posts.map((p, i) => card(p, 'h2', i === 0)).join('\n')}
</div>` }),
    one: (p: Post): string => page({ path: `/updates/${p.slug}`, title: p.title, says: p.text[0] ?? p.title, picture: { ...p.picture, src: `/updates/${p.picture.file}` }, body: `<div class="feed one">
  <a class="back" href="/updates">All updates</a>
${card(p, 'h1', true)}
</div>` }),
  };
}
