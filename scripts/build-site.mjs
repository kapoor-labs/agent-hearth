// Builds the website: the front page, the tutorial, and a demo made of the app's own screens.
// `node scripts/build-site.mjs --serve` also shows it on this computer.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { renderMarkdown } from '../src/core/markdown.js';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '_site');
const base = '/agent-hearth';
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true }); fs.writeFileSync(path.join(out, file), text); };
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true });
const { version } = JSON.parse(read('package.json'));

fs.rmSync(out, { recursive: true, force: true });
for (const file of ['index.html', 'site.css', '404.js']) copy(`site/${file}`, file);
write('404.html', read('site/404.html').replaceAll('{{base}}', base));
copy('ui/icon.svg', 'icon.svg');
copy('ui/fonts', 'fonts');
copy('docs/media', 'media');

copy('ui/js', 'demo/js');
copy('src/core/markdown.js', 'demo/js/markdown.js');
copy('src/core/schedule.js', 'demo/js/schedule.js');
copy('src/core/plan.js', 'demo/js/plan.js');
for (const file of ['server.js', 'data.js', 'demo.css']) copy(`site/demo/${file}`, `demo/demo/${file}`);
write('demo/app.css', read('ui/app.css').replaceAll('url(/fonts/', 'url(../fonts/'));
write('demo/index.html', read('ui/index.html')
  .replace('<html lang="en">', `<html lang="en" data-base="${base}/demo" data-version="${version}">`)
  .replace('<title>Hearth</title>', '<title>Hearth demo</title>\n  <meta name="description" content="Try Hearth in your browser, with made-up data.">')
  .replaceAll('"/fonts/', `"${base}/fonts/`).replace('"/icon.svg"', `"${base}/demo/icon.svg"`).replace('"/app.css">', `"${base}/demo/app.css">\n  <link rel="stylesheet" href="${base}/demo/demo/demo.css">`)
  .replace('<div class="shell">', `<aside class="demo-bar" aria-label="About this demo"><span>This is a demo with made-up data. Nothing really runs, and nothing is saved.</span><a href="${base}/#start">Get Hearth</a></aside>\n  <div class="shell">`)
  .replace('<script type="module" src="/js/app.js">', `<script type="module" src="${base}/demo/demo/server.js"></script>\n  <script type="module" src="${base}/demo/js/app.js">`));
copy('ui/icon.svg', 'demo/icon.svg');

// The app's Markdown leaves out images and local links on purpose, so they are added back here.
const tutorial = read('docs/tutorial.md');
const kept = [];
const keep = (html) => `KEPT${kept.push(html) - 1}KEPT`;
const content = renderMarkdown(tutorial
  .replace(/^!\[([^\]]*)\]\(media\/([^)]+)\)$/gm, (_, alt, file) => keep(`<img src="../media/${file}" alt="${alt}" width="1200" height="750" loading="lazy">`))
  .replace(/\[([^\]]+)\]\(\.\.\/README\.md(#[^)]+)?\)/g, (_, label, hash = '') => `[${label}](https://github.com/kapoor-labs/agent-hearth${hash})`))
  .replace(/(?:<p>)?KEPT(\d+)KEPT(?:<\/p>)?/g, (_, index) => kept[index])
  .replace(/<(\/?)h([2-6])>/g, (_, slash, level) => `<${slash}h${level - 1}>`);
write('tutorial/index.html', read('site/page.html').replace('{{title}}', /^# (.+)$/m.exec(tutorial)[1]).replace('{{description}}', 'Build an automation that reads the news and picks what matters to you, every morning.').replace('{{content}}', () => content));

const leftover = read('_site/demo/index.html').match(/(?:src|href)="\/(?!agent-hearth)[^"]*"/);
if (leftover) throw new Error(`The demo still has an address that only works in the app: ${leftover[0]}`);
console.log('Built _site');

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };
  http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    let file = path.join(out, path.normalize(decodeURIComponent(pathname)).replace(base, ''));
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    const found = pathname.startsWith(`${base}/`) && fs.existsSync(file);
    if (!found) file = path.join(out, '404.html');
    response.writeHead(found ? 200 : 404, { 'Content-Type': types[path.extname(file)] ?? 'text/plain' }).end(fs.readFileSync(file));
  }).listen(4180, '127.0.0.1', () => console.log(`http://localhost:4180${base}/`));
}
