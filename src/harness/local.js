import path from 'node:path';
import { stepEnvironment } from '../core/environment.js';
import { readJson } from '../core/paths.js';

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/** Models the user added to Copilot CLI that run on this computer. Keys in that file are never read out. */
export function localModels(env = stepEnvironment()) {
  const home = env.COPILOT_HOME || path.join(env.HOME || env.USERPROFILE || '', '.copilot');
  let saved;
  try { saved = readJson(path.join(home, 'providers.json'), {}); } catch { return []; }
  const found = [];
  for (const model of Array.isArray(saved?.models) ? saved.models : []) {
    const provider = (Array.isArray(saved.providers) ? saved.providers : []).find((entry) => entry.name === model.provider);
    try {
      const url = new URL(provider.baseUrl);
      if (LOOPBACK.test(url.hostname)) found.push({ id: `${provider.name}/${model.id}`, name: String(model.id), provider: String(provider.name), baseUrl: provider.baseUrl.replace(/\/+$/, '') });
    } catch { /* not a usable entry */ }
  }
  return found;
}

/** Says why a local model can't answer right now, or '' when it can or isn't local. Doesn't load the model. */
export async function localModelProblem(id, env) {
  const model = localModels(env).find((entry) => entry.id === id);
  if (!model) return '';
  const start = `Start its server (for example LM Studio) and run this again.`;
  try {
    const answer = await fetch(`${model.baseUrl}/models`, { signal: AbortSignal.timeout(5000) });
    if (answer.status === 401 || answer.status === 403) return '';
    if (!answer.ok) return `The local model ${model.name} isn't answering (${answer.status} from ${model.baseUrl}). ${start}`;
    const { data } = await answer.json();
    if (Array.isArray(data) && data.length && !data.some((entry) => entry.id === model.name)) return `${model.baseUrl} is running, but it doesn't have the model ${model.name}. Download or load it there first.`;
    return '';
  } catch {
    return `The local model ${model.name} isn't running: nothing answered at ${model.baseUrl}. ${start}`;
  }
}
