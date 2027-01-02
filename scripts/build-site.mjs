// Builds the website: the front page, the tutorials, and a demo made of the app's own screens.
// `node scripts/build-site.mjs --serve` also shows it on this computer. Set PORT to use another port than 4180.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { renderMarkdown } from '../src/core/markdown.js';

const root = path.resolve(import.meta.dirname, '..');
const defaultOut = path.join(root, '_site');
const defaultBase = '/agent-hearth';
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

export function buildSite({ out = defaultOut, base = defaultBase } = {}) {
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
    .replace('<div class="shell">', `<aside class="demo-bar" aria-label="About this demo"><span>This is a demo with made-up data. Nothing really runs or is saved.</span><a href="${base}/demo/?to=/runs/demo-loop">See an agent loop</a><button type="button" data-copy="npx agent-hearth">Copy <code>npx agent-hearth</code></button><a href="${base}/#start">Get Hearth</a></aside>\n  <div class="shell">`)
    .replace('<script type="module" src="/js/app.js">', `<script type="module" src="${base}/demo/demo/server.js"></script>\n  <script type="module" src="${base}/demo/js/app.js">`));
  copy('ui/icon.svg', 'demo/icon.svg');

  // The app's Markdown leaves out images and local links on purpose, so they are added back here.
  const github = 'https://github.com/kapoor-labs/agent-hearth/blob/main';
  const page = (markdown) => {
    const kept = [];
    const keep = (html) => `KEPT${kept.push(html) - 1}KEPT`;
    return renderMarkdown(markdown
      .replace(/^!\[([^\]]*)\]\(\.\.\/media\/([^)]+)\)$/gm, (_, alt, file) => keep(`<img src="${base}/media/${file}" alt="${alt}" width="1200" height="750" loading="lazy">`))
      .replace(/\[([^\]]+)\]\(([a-z-]+)\.md\)/g, (_, label, name) => keep(`<a href="${base}/tutorial/${name}/">${label}</a>`))
      .replace(/\[([^\]]+)\]\(\.\.\/([a-z-]+\.md(?:#[^)]+)?)\)/g, (_, label, file) => `[${label}](${github}/docs/${file})`))
      .replace(/<p>KEPT(\d+)KEPT<\/p>|KEPT(\d+)KEPT/g, (_, alone, inline) => kept[alone ?? inline])
      .replace(/<(\/?)h([2-6])>/g, (_, slash, level) => `<${slash}h${level - 1}>`);
  };
  for (const [file, address, description] of [
    ['README', 'tutorial', 'Put your coding agents to work: improve a project, build a feature, or run something every morning.'],
    ['improve-a-project', 'tutorial/improve-a-project', 'Let a lead, a developer and a tester find and make improvements in your project, on a separate branch.'],
    ['build-a-feature', 'tutorial/build-a-feature', 'Describe a feature, and let three agents build and check it until every requirement is met.'],
    ['every-morning', 'tutorial/every-morning', 'Build an automation that reads the news and picks what matters to you, every morning.'],
  ]) {
    const markdown = read(`docs/tutorials/${file}.md`);
    const values = { title: /^# (.+)$/m.exec(markdown)[1], description, address: `https://kapoor-labs.github.io${base}/${address}/`, content: page(markdown), back: file === 'README' ? '' : `<p class="back"><a href="${base}/tutorial/">All tutorials</a></p>` };
    write(`${address}/index.html`, read('site/page.html').replace(/\{\{(\w+)\}\}/g, (_, name) => values[name] ?? base));
  }

  const baseName = base.replace(/^\/+|\/+$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const leftover = fs.readFileSync(path.join(out, 'demo/index.html'), 'utf8').match(new RegExp(`(?:src|href)="/(?!${baseName}(?:/|"|#))[^"]*"`));
  if (leftover) throw new Error(`The demo still has an address that only works in the app: ${leftover[0]}`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const out = buildSite();
  console.log('Built _site');

  if (process.argv.includes('--serve')) {
    const port = Number(process.env.PORT) || 4180;
    const base = defaultBase;
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };
    http.createServer((request, response) => {
      const { pathname } = new URL(request.url, 'http://localhost');
      let file = path.join(out, path.normalize(decodeURIComponent(pathname)).replace(base, ''));
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      const found = pathname.startsWith(`${base}/`) && fs.existsSync(file);
      if (!found) file = path.join(out, '404.html');
      response.writeHead(found ? 200 : 404, { 'Content-Type': types[path.extname(file)] ?? 'text/plain' }).end(fs.readFileSync(file));
    }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}${base}/`));
  }
}
