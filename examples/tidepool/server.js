import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const root = import.meta.dirname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const port = Number(process.env.PORT) || 4300;

http.createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (file !== 'index.html' && !/^src\/[a-z]+\.(js|css)$/.test(file)) { response.writeHead(404).end('Not found'); return; }
  try {
    const content = await fs.readFile(path.join(root, file));
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] }).end(content);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Tidepool is at http://localhost:${port}`));
