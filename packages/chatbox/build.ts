/** Puts the finished script where the site serves it from. */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';

const at = (p: string) => new URL(p, import.meta.url);
if (existsSync(at('../../web/package.json'))) { mkdirSync(at('../../web/public/'), { recursive: true }); copyFileSync(at('./dist/box.js'), at('../../web/public/box.js')); }
