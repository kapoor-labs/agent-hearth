/** Empty in the app. The online demo is served from a folder, and sets this on <html>. */
export const BASE = document.documentElement.dataset.base ?? '';

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  today: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  automations: 'M5 4h6v6H5zM13 14h6v6h-6zM8 10v4a3 3 0 0 0 3 3h2',
  runs: 'M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10',
  library: 'M5 4v16M9 4v16M13.500 4.500l5 15M4 20h6M4 4h6',
  connections: 'M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M17 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  play: 'M7 4.500v15l12-7.500z', stop: 'M6 6h12v12H6z', pause: 'M8 5v14M16 5v14', skip: 'M5 5v14l10-7zM19 5v14',
  plus: 'M12 5v14M5 12h14', check: 'M5 12.500 10 17.500 19.500 7', cross: 'M6 6l12 12M18 6 6 18', minus: 'M6 12h12',
  alert: 'M12 8v5M12 16.500v.1M10.300 3.900 2.500 17.500A2 2 0 0 0 4.200 20.500h15.600a2 2 0 0 0 1.700-3L13.700 3.900a2 2 0 0 0-3.400 0z',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  clock: 'M12 7v5l3.500 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', spinner: 'M21 12a9 9 0 1 1-6.200-8.600',
  back: 'M15 5l-7 7 7 7', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  tool: 'M14.500 6.500a4 4 0 0 0-5.200 5.200L4 17v3h3l5.300-5.300a4 4 0 0 0 5.200-5.200L15 12l-3-3z', message: 'M4 5h16v11H9l-5 4z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4', folder: 'M3 6h6l2 2.500h10V19H3z', edit: 'M4 20h4L19 9l-4-4L4 16z', mail: 'M3 6h18v13H3zM3 7l9 7 9-7', refresh: 'M20 11a8 8 0 1 0-2.300 6M20 5v6h-6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', download: 'M12 4v11M7 11l5 5 5-5M5 20h14', script: 'M8 8l-4 4 4 4M16 8l4 4-4 4', agent: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16v4M17 18h4',
};

export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('d', ICONS[name] ?? '');
  svg.append(shape);
  return svg;
}

/** Builds an element. Text children are always added as text, never as HTML. */
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (['value', 'checked', 'disabled', 'open', 'innerHTML', 'selected'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : (key === 'href' || key === 'src') && value.startsWith('/') ? BASE + value : value);
  }
  node.append(...children.flat(4).filter((child) => child !== null && child !== undefined && child !== false && child !== ''));
  if (tag === 'select' && props?.value !== undefined) node.value = props.value;
  return node;
}

/** Replaces the content of a live area without losing the reader's place. */
export function redraw(node, children) {
  const focused = node.contains(document.activeElement) ? document.activeElement.dataset.key ?? document.activeElement.id : null;
  const open = new Set([...node.querySelectorAll('details[data-key][open]')].map((item) => item.dataset.key));
  const height = node.offsetHeight;
  node.style.minHeight = `${height}px`;
  node.replaceChildren(...[children].flat(4).filter(Boolean));
  for (const item of node.querySelectorAll('details[data-key]')) if (open.has(item.dataset.key)) item.open = true;
  if (focused) (node.querySelector(`[data-key="${CSS.escape(focused)}"]`) ?? node.querySelector(`#${CSS.escape(focused)}`))?.focus({ preventScroll: true });
  requestAnimationFrame(() => { node.style.minHeight = ''; });
}
