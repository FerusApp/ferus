/** Writes the few outside addresses the pages link to. The static pages read this file, the app imports src/links.ts. */
import { writeFileSync } from 'node:fs';
import { LINKS } from './src/links.ts';

writeFileSync(new URL('./public/links.js', import.meta.url), `window.FERUS_LINKS=${JSON.stringify(LINKS)};\n`);
