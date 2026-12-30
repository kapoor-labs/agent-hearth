// Records the pictures and film in docs/media from the demo. Needs Google Chrome and ffmpeg.
// Run `node scripts/build-site.mjs --serve` in another terminal first.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const site = 'http://localhost:4180/agent-hearth/demo';
const media = path.resolve(import.meta.dirname, '../docs/media');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-film-'));
const [width, height] = [1200, 750];

const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${temp}/profile`, `--window-size=${width},${height}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((resolve, reject) => {
  let text = '';
  chrome.on('error', reject);
  chrome.stderr.on('data', (data) => { text += data; const found = /127\.0\.0\.1:(\d+)/.exec(text); if (found) resolve(found[1]); });
});
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((item) => item.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
const waiting = new Map();
let lastId = 0;
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  // Leaving the unsaved form asks a question, which is right in the app but not wanted in the film.
  if (message.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  if (!message.id) return;
  const { resolve, reject } = waiting.get(message.id);
  waiting.delete(message.id);
  if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++lastId, { resolve, reject }); socket.send(JSON.stringify({ id: lastId, method, params })); });
const run = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

// The app is filmed inside a frame, so the caption and pointer stay put when the page changes.
const strip = 64;
const app = (expression) => run(`((document, window) => (${expression}))(app.contentDocument, app.contentWindow)`);
const stage = `(() => {
  document.head.innerHTML = '<style>@font-face{font-family:Newsreader;src:url(/agent-hearth/fonts/Newsreader.woff2);font-weight:200 800}body{margin:0;background:#2b2723;overflow:hidden}#caption{height:${strip}px;display:grid;place-items:center;color:#fdfaf4;font:500 27px/1 Newsreader,serif}iframe{display:block;border:0;width:${width}px;height:${height}px;background:#f4eee3}#pointer{position:fixed;left:0;top:0;pointer-events:none;transition:transform .5s cubic-bezier(.3,.1,.2,1);transform:translate(820px,480px)}#pointer.down svg{transform:scale(.8)}</style>';
  document.body.innerHTML = '<div id="caption"></div><iframe id="app"></iframe><div id="pointer"><svg width="28" height="28" viewBox="0 0 26 26"><path d="M4 2v19l5-4.600 3.200 7.300 3.600-1.600-3.200-7.100H20z" fill="#2b2723" stroke="#fff" stroke-width="1.600"/></svg></div>';
})()`;
const hideBar = `(() => { const style = document.createElement('style'); style.textContent = '.demo-bar{display:none!important}.side,.sidebar{height:100vh!important}'; document.head.append(style); })()`;
const openInFrame = async (address) => {
  await run(`new Promise((resolve) => { app.onload = resolve; app.src = '${site}${address}'; })`);
  await app(hideBar);
  await sleep(900);
};
const find = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.getClientRects().length && node.textContent.trim().startsWith(${JSON.stringify(text)}))`;
const point = async (expression) => {
  const place = await app(`(() => { const node = ${expression}; if (!node) return null; const box = node.getBoundingClientRect(); return { x: box.x + Math.min(box.width / 2, 150), y: box.y + box.height / 2 + ${strip} }; })()`);
  if (!place) throw new Error(`Not on the page: ${expression}`);
  await run(`pointer.style.transform = 'translate(${place.x - 4}px, ${place.y - 2}px)'`);
  await sleep(560);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place });
  return place;
};
const click = async (expression) => {
  const place = await point(expression);
  await run(`pointer.classList.add('down')`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...place, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...place, button: 'left', clickCount: 1 });
  await sleep(120);
  await run(`pointer.classList.remove('down')`);
};
const choose = async (key) => {
  const field = `document.querySelector('[data-key=${key}]')`;
  await point(field);
  await app(`(() => { const node = ${field}; node.value = node.options[1].value; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); })()`);
};
const type = async (text) => { for (const letter of text) { await send('Input.insertText', { text: letter }); await sleep(40); } };
const caption = (text) => run(`caption.textContent = ${JSON.stringify(text)}`);
const bring = async (expression) => { await app(`${expression}.scrollIntoView({ block: 'center', behavior: 'smooth' })`); await sleep(550); };
const picture = async (file, clip) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip && { clip }) });
  fs.writeFileSync(path.join(media, file), Buffer.from(data, 'base64'));
};

try {
  fs.mkdirSync(media, { recursive: true });
  await send('Page.enable');
  const size = (tall) => send('Emulation.setDeviceMetricsOverride', { width, height: tall, deviceScaleFactor: 1, mobile: false });
  await size(height);
  for (const [address, file] of [['/', 'today.png'], ['/automations/speaker-calls', 'history.png']]) {
    await send('Page.navigate', { url: `${site}${address}` });
    await sleep(1800);
    await run(hideBar);
    await picture(file);
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 640, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: site.replace('/demo', '/') });
  await sleep(1200);
  await run(`(() => {
    document.head.innerHTML = '<style>@font-face{font-family:Newsreader;src:url(/agent-hearth/fonts/Newsreader.woff2);font-weight:200 800}@font-face{font-family:Inter;src:url(/agent-hearth/fonts/Inter.woff2);font-weight:100 900}body{margin:0;width:1280px;height:640px;overflow:hidden;background:#f4eee3;color:#2b2723;position:relative}.words{position:absolute;left:64px;top:64px;width:500px}.brand{display:flex;gap:14px;align-items:center;font:500 38px/1 Newsreader,serif}h1{font:500 82px/1.020 Newsreader,serif;letter-spacing:-.02em;margin:84px 0 28px}mark{background:linear-gradient(transparent 12%,#f1cf6b 12%,#f1cf6b 88%,transparent 88%);color:inherit;padding:0 .06em;margin:0 -.06em}p{font:400 27px/1.450 Inter,sans-serif;color:#5a5047;margin:0}.shot{position:absolute;left:620px;top:84px;width:960px;border:1px solid #cbbda5;border-radius:10px}</style>';
    document.body.innerHTML = '<div class="words"><div class="brand"><img src="/agent-hearth/icon.svg" width="44" height="44" alt="">Hearth</div><h1>Give your agents a <mark>routine</mark></h1><p>Schedule and watch agent automations on your own Mac or Windows PC.</p></div><img class="shot" alt="" src="data:image/png;base64,${fs.readFileSync(path.join(media, 'today.png'), 'base64')}">';
  })()`);
  await sleep(800);
  await picture('social.png');

  await size(height + strip);
  await run(stage);
  await openInFrame('/');
  await caption('See what needs you today');
  await sleep(300);
  await picture('film.png');

  const frames = [];
  let filming = true;
  const camera = (async () => {
    while (filming) {
      const at = performance.now();
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
      const file = path.join(temp, `${String(frames.length).padStart(5, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ file, at });
      await sleep(Math.max(0, 100 - (performance.now() - at)));
    }
  })();
  const nav = (text) => find('nav a', text);

  await sleep(2000);
  await click(nav('Automations'));
  await sleep(400);
  await caption('Build an automation from scripts and agents');
  await click(find('main a, main button', 'New automation'));
  await sleep(500);
  await click(`document.querySelector('main input')`);
  await type('Morning reading');
  await bring(find('button', 'Add script step'));
  await click(find('button', 'Add script step'));
  await sleep(300);
  await choose('ref-0');
  await sleep(500);
  await bring(find('button', 'Add agent step'));
  await click(find('button', 'Add agent step'));
  await sleep(300);
  await choose('ref-1');
  await sleep(700);
  await caption('Choose when it runs');
  await bring(find('label', 'Daily'));
  await click(find('label', 'Daily'));
  await sleep(1600);

  await caption('Run one now, and watch it live');
  await openInFrame('/automations/news-digest');
  await click(find('main button', 'Run now'));
  for (let i = 0; i < 80 && !(await app(`Boolean(${find('main button', 'Run again')})`)); i++) await sleep(250);
  await caption('Read what it found');
  await click(find('main button, main a, main [role=tab]', 'Write the digest'));
  await sleep(3000);
  await caption('See if an automation is worth keeping');
  await click(nav('Automations'));
  await sleep(500);
  await click(find('main a', 'Speaker calls'));
  await sleep(3200);
  filming = false;
  await camera;

  const lines = frames.flatMap(({ file, at }, index) => {
    const next = frames[index + 1];
    const length = !next ? 0.1 : (next.at - at) / 1000;
    return [`file '${file}'`, `duration ${length.toFixed(3)}`];
  });
  lines.push(`file '${frames.at(-1).file}'`);
  fs.writeFileSync(path.join(temp, 'frames.txt'), lines.join('\n'));
  const input = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(temp, 'frames.txt')];
  execFileSync('ffmpeg', [...input, '-vf', 'fps=20,format=yuv420p', '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', path.join(media, 'hearth.mp4')]);
  execFileSync('ffmpeg', [...input, '-vf', 'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', path.join(media, 'hearth.gif')]);
  for (const file of fs.readdirSync(media)) console.log(file, `${Math.round(fs.statSync(path.join(media, file)).size / 1024)} KB`);
} finally {
  socket.close();
  chrome.kill();
  await sleep(500);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
