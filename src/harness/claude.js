import path from 'node:path';
import { ensureDir, isWindows, writeFileAtomic } from '../core/paths.js';
import { copySkills, describeArguments, short, toolLabel } from './common.js';

const TOOLS = { read: ['Read', 'Glob', 'Grep'], write: ['Write', 'Edit'], shell: isWindows ? ['PowerShell', 'Bash'] : ['Bash'], web: ['WebFetch', 'WebSearch'] };

/** Claude's rules write full paths with two leading slashes, and Windows drives as /c/. */
const rulePath = (folder) => `/${folder.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`)}/**`;

const resultText = (content) => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'));

export const claude = {
  id: 'claude',
  label: 'Claude Code',
  binary: 'claude',
  modelRequired: false,
  models: ['haiku', 'sonnet', 'opus'],
  install: { command: 'npm install -g @anthropic-ai/claude-code', signIn: 'claude auth login', docs: 'https://code.claude.com/docs/en/setup' },

  prepare({ agent, skills, connections, model, stepDir, cwd, readable, writable, limits }) {
    const config = ensureDir(path.join(stepDir, 'private', 'claude'));
    const instructions = path.join(config, 'instructions.md');
    const mcp = path.join(config, 'mcp.json');
    writeFileAtomic(instructions, agent.instructions);
    writeFileAtomic(mcp, JSON.stringify({ mcpServers: connections.mcpServers }));
    const tools = [...agent.permissions.flatMap((permission) => TOOLS[permission]), ...(skills.length ? ['Skill'] : [])];
    const allowed = [
      ...(agent.permissions.includes('write') ? [cwd, ...writable].map((folder) => `Edit(${rulePath(folder)})`) : []),
      ...(agent.permissions.includes('shell') ? TOOLS.shell : []),
      ...(agent.permissions.includes('web') ? TOOLS.web : []),
      ...(skills.length ? ['Skill'] : []),
      ...Object.keys(connections.mcpServers).map((name) => `mcp__${name}__*`),
    ];
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--permission-mode', 'default', '--permission-prompts', 'none',
      '--append-system-prompt-file', instructions, '--strict-mcp-config', '--mcp-config', mcp,
      // The user's own settings stay on because they can hold the sign-in; project settings could run code we didn't choose.
      '--setting-sources', 'user', `--tools=${tools.join(',')}`,
    ];
    if (allowed.length) args.push('--allowedTools', ...allowed);
    for (const folder of [...readable, ...writable]) args.push('--add-dir', folder);
    if (skills.length) {
      const plugin = path.join(config, 'plugin');
      writeFileAtomic(path.join(plugin, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'hearth', description: 'Skills for this step', version: '1.0.0' }));
      copySkills(skills, path.join(plugin, 'skills'));
      args.push('--plugin-dir', plugin);
    }
    if (model) args.push('--model', model);
    if (limits.dollars) args.push('--max-budget-usd', String(limits.dollars));
    return { args, env: { DISABLE_AUTOUPDATER: '1' } };
  },

  createParser() {
    const state = { model: '', final: '', result: null, denied: new Map(), calls: new Map() };
    return {
      line(raw) {
        let event;
        try { event = JSON.parse(raw); } catch { return raw.trim() ? [{ type: 'log', text: raw }] : []; }
        if (event.type === 'system' && event.subtype === 'init') {
          state.model = event.model ?? '';
          return (event.mcp_servers ?? []).filter((server) => server.status === 'failed' || server.status === 'needs-auth')
            .map((server) => ({ type: 'tool_error', title: `Tool server ${server.name}`, text: server.status === 'failed' ? 'It could not be started.' : 'It needs you to sign in.' }));
        }
        if (event.type === 'system' && event.subtype === 'permission_denied') {
          if (state.denied.has(event.tool_use_id)) return [];
          const title = state.calls.get(event.tool_use_id) ?? toolLabel(event.tool_name);
          state.denied.set(event.tool_use_id, title);
          return [{ type: 'denied', title, text: short(event.message) }];
        }
        if (event.type === 'assistant') {
          return (event.message?.content ?? []).flatMap((part) => {
            if (part.type === 'text' && part.text.trim()) {
              if (!event.parent_tool_use_id) state.final = part.text;
              return [{ type: 'message', text: part.text }];
            }
            if (part.type !== 'tool_use') return [];
            const title = toolLabel(part.name);
            state.calls.set(part.id, title);
            return [{ type: 'tool', title, text: describeArguments(part.input) }];
          });
        }
        if (event.type === 'user' && Array.isArray(event.message?.content)) {
          return event.message.content.filter((part) => part.type === 'tool_result' && !state.denied.has(part.tool_use_id)).flatMap((part) => {
            const text = short(resultText(part.content));
            return text ? [{ type: part.is_error ? 'tool_error' : 'tool_result', title: state.calls.get(part.tool_use_id) ?? 'Tool', text }] : [];
          });
        }
        if (event.type === 'result') {
          state.result = event;
          if (event.result && !event.is_error) state.final = event.result;
          const missed = (event.permission_denials ?? []).filter((denial) => !state.denied.has(denial.tool_use_id));
          return missed.map((denial) => {
            const title = toolLabel(denial.tool_name);
            state.denied.set(denial.tool_use_id, title);
            return { type: 'denied', title, text: describeArguments(denial.tool_input) };
          });
        }
        return [];
      },
      finish({ code, stderr }) {
        const { result } = state;
        const usage = { model: state.model };
        if (result) {
          usage.dollars = result.total_cost_usd;
          usage.inputTokens = (result.usage?.input_tokens ?? 0) + (result.usage?.cache_read_input_tokens ?? 0) + (result.usage?.cache_creation_input_tokens ?? 0);
          usage.outputTokens = result.usage?.output_tokens ?? 0;
        }
        const limits = { error_max_turns: 'Claude reached its turn limit.', error_max_budget_usd: 'Claude reached the spending limit you set.' };
        let error = '';
        // Claude can report "success" together with is_error, so both have to be checked.
        if (result?.is_error || (result && result.subtype !== 'success')) error = limits[result.subtype] ?? explain(result.errors?.join(' ') || result.result || 'Claude reported an error.');
        else if (code !== 0) error = explain(stderr.trim() || `Claude stopped with code ${code}.`);
        else if (!result) error = 'Claude stopped before it finished. The full log may say why.';
        return { error, final: state.final, denied: [...state.denied.values()], usage };
      },
    };
  },
};

function explain(message) {
  const text = message.slice(0, 600);
  if (/unknown option/i.test(text)) return `Your Claude Code version is too old for Hearth. Update it with “claude update”. (${text})`;
  if (/\/login|not logged in|invalid api key|authentication|OAuth/i.test(text)) return `Claude Code isn't signed in. Run “claude auth login” in a terminal, then run this again. (${text})`;
  return text;
}
