// Collects feed items that haven't been covered yet. The last step marks them as covered.
import fs from 'node:fs';
import path from 'node:path';

const feeds = process.env.HEARTH_INPUT_FEEDS.split(/[\s,]+/).filter(Boolean);
const limit = Number(process.env.HEARTH_INPUT_LIMIT) || 30;
const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(process.env.HEARTH_STATE_DIR, name), 'utf8')); } catch { return []; } };
const covered = new Set(read('covered.json'));

const decode = (text) => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10))).replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (block, name) => decode(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block)?.[1] ?? '');

const items = [];
const failed = [];
for (const feed of feeds) {
  try {
    const response = await fetch(feed, { headers: { 'User-Agent': 'Hearth feed reader' }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`it answered ${response.status}`);
    const source = await response.text();
    const blocks = source.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
    if (!blocks.length) throw new Error('no items were found in it');
    for (const block of blocks) {
      const link = tag(block, 'link') || /<link[^>]*href="([^"]+)"/i.exec(block)?.[1]?.replace(/&amp;/g, '&') || '';
      if (link && !covered.has(link) && !items.some((item) => item.link === link)) items.push({ title: tag(block, 'title'), link, about: (tag(block, 'description') || tag(block, 'summary')).slice(0, 400) });
    }
  } catch (error) {
    failed.push(feed);
    console.error(`${feed}: ${error.message}`);
  }
}
if (failed.length === feeds.length) { console.error('None of the feeds could be read.'); process.exit(1); }

const chosen = items.slice(0, limit);
fs.writeFileSync(path.join(process.env.HEARTH_STATE_DIR, 'pending.json'), JSON.stringify(chosen.map((item) => item.link)));
for (const item of chosen) console.log(`- [${item.title}](${item.link})${item.about ? `\n  ${item.about}` : ''}`);

fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify(chosen.length
  ? { outcome: 'results', summary: `${chosen.length} new items.`, metrics: { items: chosen.length } }
  : { outcome: 'nothing', summary: 'No new items in your feeds.', metrics: { items: 0 }, stop: true }));
