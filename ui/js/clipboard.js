/** Says whether it worked. Browsers can refuse, and some pages have no clipboard at all. */
export async function copyText(text, clipboard = globalThis.navigator?.clipboard) {
  try { await clipboard.writeText(text); return true; } catch { return false; }
}