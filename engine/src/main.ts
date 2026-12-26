import { Engine } from './engine.ts';
import { readSettings } from './settings.ts';

const engine = new Engine(readSettings());
const port = await engine.start();
console.log(`Ferus engine on port ${port}`);
let ending = false;
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { if (ending) return; ending = true; void engine.stop().then(() => process.exit(0)); });
