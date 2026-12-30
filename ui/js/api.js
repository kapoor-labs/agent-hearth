export class ApiError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.fields = body?.fields ?? {}; this.runId = body?.runId; }
}

export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method === 'GET' ? {} : { 'X-Hearth': '1' }) }, body: body && JSON.stringify(body) });
  } catch { throw new ApiError('Hearth isn’t running. Start it again from the terminal.', 0); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { window.location.reload(); throw new ApiError(data.error, 401); }
  if (!response.ok) throw new ApiError(data.error ?? 'Something went wrong.', response.status, data);
  return data;
}
export const get = (path) => api(path);
export const post = (path, body) => api(path, { method: 'POST', body });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const remove = (path) => api(path, { method: 'DELETE' });

const listeners = new Set();
export const onChange = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

/** One shared stream says "something changed". Views then ask for what they show. */
export function connect(onState) {
  const source = new EventSource('/api/stream');
  let waiting;
  let down;
  source.addEventListener('change', () => { clearTimeout(waiting); waiting = setTimeout(() => listeners.forEach((listener) => listener()), 80); });
  source.onopen = () => { clearTimeout(down); onState(true); listeners.forEach((listener) => listener()); };
  source.onerror = () => { clearTimeout(down); down = setTimeout(() => onState(false), 2500); };
}
