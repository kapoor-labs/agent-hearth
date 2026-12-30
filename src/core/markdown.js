// Small Markdown renderer shared by the emails and the screens. Everything is escaped first, because
// agent answers can contain text copied from anywhere on the web.
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function inline(source) {
  const kept = [];
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  const link = (label, url) => keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  let text = escapeHtml(source.replaceAll('\u0000', ''))
    .replace(/(`+)(.+?)\1/g, (_, ticks, code) => keep(`<code>${code.trim()}</code>`))
    .replace(/!?\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)(?:\s+&quot;[^)]*)?\)/g, (_, label, url) => link(label, url))
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)'\]]/g, (url) => (/&(quot|gt|lt|#39);?$/.test(url) ? url : link(url, url)))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>');
  for (let pass = 0; pass < 3 && text.includes('\u0000'); pass++) text = text.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[index]);
  return text;
}

const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function renderList(lines) {
  let html = '';
  let index = 0;
  const level = (indent) => {
    const ordered = /\d/.test(ITEM.exec(lines[index])[2]);
    html += ordered ? '<ol>' : '<ul>';
    while (index < lines.length) {
      const match = ITEM.exec(lines[index]);
      if (match && match[1].length < indent) break;
      if (match && match[1].length > indent + 1) { html = html.replace(/<\/li>$/, ''); level(match[1].length); html += '</li>'; continue; }
      index++;
      if (!match) { html = html.replace(/<\/li>$/, ` ${inline(lines[index - 1].trim())}</li>`); continue; }
      const task = /^\[([ xX])\]\s+(.*)$/.exec(match[3]);
      html += `<li>${task ? `${task[1] === ' ' ? '☐' : '☑'} ${inline(task[2])}` : inline(match[3])}</li>`;
    }
    html += ordered ? '</ol>' : '</ul>';
  };
  level(ITEM.exec(lines[0])[1].length);
  return html;
}

export function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      const body = [];
      for (index++; index < lines.length && !lines[index].trim().startsWith(fence[1]); index++) body.push(lines[index]);
      index++;
      html.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
    } else if (!line.trim()) index++;
    else if (/^#{1,6}\s/.test(line)) {
      const [, marks, title] = /^(#+)\s+(.*?)\s*#*$/.exec(line);
      const level = Math.min(6, marks.length + 1);
      html.push(`<h${level}>${inline(title)}</h${level}>`);
      index++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push('<hr>'); index++; }
    else if (/^\s*>/.test(line)) {
      const body = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) body.push(lines[index++].replace(/^\s*>\s?/, ''));
      html.push(`<blockquote>${renderMarkdown(body.join('\n'))}</blockquote>`);
    } else if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[index + 1] ?? '') && (lines[index + 1] ?? '').includes('-')) {
      const head = cells(line);
      const rows = [];
      for (index += 2; index < lines.length && lines[index].includes('|') && lines[index].trim(); index++) rows.push(cells(lines[index]));
      html.push(`<div class="table-scroll"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${head.map((_, column) => `<td>${inline(row[column] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (ITEM.test(line)) {
      const body = [];
      while (index < lines.length && lines[index].trim() && (ITEM.test(lines[index]) || /^\s+\S/.test(lines[index]))) body.push(lines[index++]);
      html.push(renderList(body));
    } else {
      const body = [];
      while (index < lines.length && lines[index].trim() && !/^(\s*(```|~~~)|#{1,6}\s|\s*>)/.test(lines[index]) && !(body.length && ITEM.test(lines[index]))) body.push(lines[index++]);
      html.push(`<p>${body.map(inline).join('<br>')}</p>`);
    }
  }
  return html.join('\n');
}
