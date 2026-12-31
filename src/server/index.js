import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db } from '../core/db.js';
import { UserError } from '../core/definitions.js';
import { captureEnvironment } from '../core/environment.js';
import { appHome, isInside, isWindows, packageRoot } from '../core/paths.js';
import { accessKey, loadSettings } from '../core/settings.js';
import { recover } from '../runner/recover.js';
import { applyRetention } from '../runner/start.js';
import { handleApi, refreshHealth } from './api.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const BODY_LIMIT = 4 * 1024 * 1024;
const UI = path.join(packageRoot, 'ui');
// These two have no server code in them, so the screens use the same copy.
const SHARED = { '/js/markdown.js': path.join(packageRoot, 'src/core/markdown.js'), '/js/schedule.js': path.join(packageRoot, 'src/core/schedule.js'), '/js/plan.js': path.join(packageRoot, 'src/core/plan.js') };

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store',
};

const matches = (given, expected) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const proof = (challenge) => crypto.createHmac('sha256', accessKey()).update(`${appHome()}:${challenge}`).digest('hex');

async function readBody(request) {
  if (!['POST', 'PUT'].includes(request.method)) return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw Object.assign(new UserError('That is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch { /* reported below */ }
  throw new UserError('The request could not be read.');
}

/** Tells open pages when something changed, whichever process changed it. */
function changeFeed() {
  const clients = new Set();
  let timer;
  let seen;
  let own = 0;
  let beat;
  const version = () => `${db().prepare('PRAGMA data_version').get().data_version}.${own}`;
  const check = () => {
    try {
      const current = version();
      if (current === seen) return;
      seen = current;
      for (const client of clients) client.write(`event: change\ndata: ${JSON.stringify(current)}\n\n`);
    } catch { /* try again on the next tick */ }
  };
  return {
    touch() { own++; },
    add(response) {
      response.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream' });
      response.write('retry: 2000\n\n');
      if (!clients.size) { seen = version(); timer = setInterval(check, 600); beat = setInterval(() => { for (const client of clients) client.write(': still here\n\n'); }, 30_000); }
      clients.add(response);
      response.on('close', () => { clients.delete(response); if (!clients.size) { clearInterval(timer); clearInterval(beat); } });
    },
  };
}

function sendFile(response, file) {
  const extension = path.extname(file);
  const content = fs.readFileSync(file);
  response.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extension] ?? 'application/octet-stream', 'Cache-Control': extension === '.woff2' ? 'max-age=86400' : 'no-cache' });
  response.end(content);
}

export function createServer() {
  const feed = changeFeed();
  const server = http.createServer(async (request, response) => {
    const { port } = server.address();
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const send = (status, value) => { response.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)); };
    try {
      const { host } = request.headers;
      const { webAddress } = loadSettings();
      const isWeb = Boolean(webAddress) && host === webAddress;
      if (!isWeb && !hosts.includes(host)) return send(403, { error: 'Hearth doesn’t know this address. Open Hearth on the computer it runs on, and add the address under Settings, Web address.' });
      const origins = isWeb ? [`https://${webAddress}`] : hosts.map((name) => `http://${name}`);
      const url = new URL(request.url, `http://${host}`);
      const cookieName = `hearth_${port}`;
      const cookie = (request.headers.cookie ?? '').split(';').map((part) => part.trim().split('=')).find(([name]) => name === cookieName)?.[1];
      const isChange = !['GET', 'HEAD'].includes(request.method);
      const isApi = url.pathname.startsWith('/api/');

      if (url.pathname === '/api/hello') return send(200, { app: 'hearth', proof: proof(url.searchParams.get('challenge')?.slice(0, 100)) });
      if (!isApi && url.searchParams.has('key')) {
        if (!matches(url.searchParams.get('key'), accessKey())) { response.writeHead(403, { ...HEADERS, 'Content-Type': TYPES['.html'] }); return response.end(fs.readFileSync(path.join(UI, 'locked.html'))); }
        // A sign-in page in front of the web address sends people here from another site, and a Strict cookie would be left out.
        response.writeHead(302, { ...HEADERS, 'Set-Cookie': `${cookieName}=${accessKey()}; HttpOnly; ${isWeb ? 'Secure; SameSite=Lax' : 'SameSite=Strict'}; Path=/; Max-Age=31536000`, Location: url.pathname });
        return response.end();
      }
      const signedIn = matches(cookie, accessKey());

      if (isApi) {
        if (!signedIn) return send(401, { error: 'Open Hearth from the terminal again.' });
        // Another website can make a browser send requests here, but it can't add this header or fake its own origin.
        if (isChange && (request.headers['x-hearth'] !== '1' || (request.headers.origin && !origins.includes(request.headers.origin)))) return send(403, { error: 'This request did not come from Hearth.' });
        if (url.pathname === '/api/stream') return feed.add(response);
        const result = await handleApi({ method: request.method, path: url.pathname.slice(4), query: url.searchParams, body: await readBody(request) });
        if (isChange) feed.touch();
        if (result?.download) {
          // Agents write these files, so the browser saves them and never opens them as a page here.
          response.writeHead(200, { ...HEADERS, 'Content-Security-Policy': "sandbox; default-src 'none'", 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(result.download).size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(result.download)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}` });
          return fs.createReadStream(result.download).on('error', () => response.destroy()).pipe(response);
        }
        return send(200, result ?? { ok: true });
      }

      if (isChange) return send(405, { error: 'Not allowed.' });
      const wanted = SHARED[url.pathname] ?? path.join(UI, path.normalize(decodeURIComponent(url.pathname)));
      const isAsset = SHARED[url.pathname] || (isInside(UI, wanted) && path.extname(wanted) && fs.existsSync(wanted) && fs.statSync(wanted).isFile());
      if (isAsset) return sendFile(response, wanted);
      if (path.extname(url.pathname)) return send(404, { error: 'Not found.' });
      return sendFile(response, path.join(UI, signedIn ? 'index.html' : 'locked.html'));
    } catch (error) {
      if (!error.status) console.error(error);
      if (response.headersSent) return response.destroy();
      return send(error.status ?? 500, { error: error.status ? error.message : `Something went wrong: ${error.message}`, fields: error.fields, runId: error.runId });
    }
  });
  return server;
}

const listen = (server, port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
});

const webLink = () => { const { webAddress } = loadSettings(); return webAddress ? `\nOn other devices: https://${webAddress}/?key=${accessKey()}` : ''; };

/** True when the program on that port is this same Hearth. It has to prove it knows the access key. */
async function isAlreadyOpen(port) {
  try {
    const challenge = crypto.randomBytes(16).toString('hex');
    const response = await fetch(`http://127.0.0.1:${port}/api/hello?challenge=${challenge}`, { signal: AbortSignal.timeout(1500) });
    return matches((await response.json()).proof, proof(challenge));
  } catch { return false; }
}

function openBrowser(url) {
  const [command, args] = isWindows ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['/usr/bin/open', [url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

export async function openApp({ port: first = 4177, open = true } = {}) {
  const server = createServer();
  let port = first;
  for (; ; port++) {
    try { await listen(server, port); break; } catch (error) {
      if (error.code !== 'EADDRINUSE' || port >= first + 10) throw error;
      if (await isAlreadyOpen(port)) {
        const url = `http://127.0.0.1:${port}/?key=${accessKey()}`;
        console.log(`Hearth is already open at ${url}${webLink()}`);
        if (open) openBrowser(url);
        return null;
      }
    }
  }
  captureEnvironment();
  const url = `http://127.0.0.1:${port}/?key=${accessKey()}`;
  console.log(`Hearth is open at ${url}${webLink()}\nSchedules and running automations carry on after you close this window.`);
  if (open) openBrowser(url);

  const upkeep = () => recover().catch((error) => console.error(error));
  await upkeep();
  applyRetention(loadSettings().retentionDays);
  refreshHealth();
  setInterval(upkeep, 30_000).unref();
  setInterval(() => applyRetention(loadSettings().retentionDays), 6 * 3_600_000).unref();
  return server;
}
