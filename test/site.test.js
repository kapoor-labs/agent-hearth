import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildSite } from '../scripts/build-site.mjs';

const BASE = '/agent-hearth';
const REQUIRED_PAGES = [
  'index.html',
  '404.html',
  'tutorial/index.html',
  'tutorial/improve-a-project/index.html',
  'tutorial/build-a-feature/index.html',
  'tutorial/every-morning/index.html',
  'demo/index.html',
];

const isExternalOrSpecial = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
const stripQueryHash = (ref) => ref.split(/[?#]/, 1)[0];

function walkFiles(dir, predicate) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    if (predicate(full)) out.push(full);
  }
  return out;
}

function resolveLocal(siteDir, fromFile, rawRef, base) {
  const clean = stripQueryHash(rawRef);
  if (!clean) return null;
  const relFrom = path.relative(siteDir, fromFile).replaceAll(path.sep, '/');
  let target;
  if (clean.startsWith('/')) {
    if (clean !== base && !clean.startsWith(`${base}/`)) {
      throw new Error(`Unexpected local base path in ${relFrom}: "${rawRef}" (expected prefix "${base}/")`);
    }
    const sub = clean.slice(base.length).replace(/^\/+/, '');
    target = path.resolve(siteDir, sub);
  } else {
    target = path.resolve(path.dirname(fromFile), clean);
  }
  const relTarget = path.relative(siteDir, target);
  if (relTarget.startsWith('..') || path.isAbsolute(relTarget)) {
    throw new Error(`Local reference escapes site output in ${relFrom}: "${rawRef}"`);
  }
  if (clean.endsWith('/') || (fs.existsSync(target) && fs.statSync(target).isDirectory())) {
    return path.join(target, 'index.html');
  }
  return target;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function verifyBuiltSite(siteDir, base = BASE) {
  for (const page of REQUIRED_PAGES) {
    const full = path.join(siteDir, page);
    assert.ok(fs.existsSync(full), `Missing generated page: ${page}`);
    assert.ok(fs.statSync(full).size > 0, `Generated page is empty: ${page}`);
  }

  // Check HTML script, stylesheet, font, image, video, and link references.
  for (const file of walkFiles(siteDir, (f) => f.endsWith('.html'))) {
    const rel = path.relative(siteDir, file).replaceAll(path.sep, '/');
    const html = fs.readFileSync(file, 'utf8');
    for (const [, raw] of html.matchAll(/\b(?:src|href|poster)="([^"]+)"/g)) {
      if (isExternalOrSpecial(raw)) continue;
      const target = resolveLocal(siteDir, file, raw, base);
      if (target && !fs.existsSync(target)) {
        throw new Error(`Missing local asset referenced in ${rel}: "${raw}"`);
      }
    }
  }

  // Check CSS url() references (fonts, images, etc.).
  for (const file of walkFiles(siteDir, (f) => f.endsWith('.css'))) {
    const rel = path.relative(siteDir, file).replaceAll(path.sep, '/');
    const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, quoted] of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      const raw = quoted.trim();
      if (!raw || isExternalOrSpecial(raw)) continue;
      const target = resolveLocal(siteDir, file, raw, base);
      if (target && !fs.existsSync(target)) {
        throw new Error(`Missing CSS asset referenced in ${rel}: "${raw}"`);
      }
    }
  }

  // Check static and dynamic imports in emitted demo JavaScript.
  const demoDir = path.join(siteDir, 'demo');
  for (const file of walkFiles(demoDir, (f) => f.endsWith('.js'))) {
    const rel = path.relative(siteDir, file).replaceAll(path.sep, '/');
    const js = stripJsComments(fs.readFileSync(file, 'utf8'));
    const patterns = [
      /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of patterns) {
      for (const [, spec] of js.matchAll(pattern)) {
        if (isExternalOrSpecial(spec)) continue;
        if (!spec.startsWith('./') && !spec.startsWith('../') && !spec.startsWith('/')) continue;
        const target = resolveLocal(siteDir, file, spec, base);
        if (target && !fs.existsSync(target)) {
          throw new Error(`Missing imported demo module in ${rel}: "${spec}"`);
        }
      }
    }
  }
}

function withTempSite(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-site-smoke-'));
  const siteDir = path.join(dir, 'out');
  try {
    buildSite({ out: siteDir, base: BASE });
    return fn(siteDir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('built website and demo emit valid pages, local assets, and demo imports', () => {
  withTempSite((siteDir) => {
    verifyBuiltSite(siteDir, BASE);
  });
});

test('ignores external and data URLs while catching missing assets, modules, and bad base paths', () => {
  withTempSite((siteDir) => {
    const indexPath = path.join(siteDir, 'index.html');
    const original = fs.readFileSync(indexPath, 'utf8');
    fs.writeFileSync(
      indexPath,
      original.replace(
        '</body>',
        '<a href="https://example.com/ok">ext</a><img src="data:image/svg+xml,<svg/>" alt=""></body>',
      ),
    );
    verifyBuiltSite(siteDir, BASE);

    // Bad local base path fails with a clear message.
    const demoIndex = path.join(siteDir, 'demo/index.html');
    const demoHtml = fs.readFileSync(demoIndex, 'utf8');
    fs.writeFileSync(demoIndex, demoHtml.replace(`${BASE}/demo/app.css`, '/app.css'));
    assert.throws(() => verifyBuiltSite(siteDir, BASE), /Unexpected local base path in demo\/index\.html: "\/app\.css"/);
    fs.writeFileSync(demoIndex, demoHtml);

    // Missing emitted demo module fails with a clear message.
    fs.rmSync(path.join(siteDir, 'demo/js/schedule.js'));
    assert.throws(() => verifyBuiltSite(siteDir, BASE), /Missing imported demo module in demo\/demo\/server\.js: "\.\.\/js\/schedule\.js"/);
  });
});
