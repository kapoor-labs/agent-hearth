import fs from 'node:fs';
import path from 'node:path';

const file = (name) => path.join(process.env.HEARTH_STATE_DIR, name);
const read = (name) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return []; } };
fs.writeFileSync(file('covered.json'), JSON.stringify([...read('covered.json'), ...read('pending.json')].slice(-5000)));
fs.rmSync(file('pending.json'), { force: true });
