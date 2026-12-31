import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, writeFileAtomic } from '../core/paths.js';
import { COPILOT_MODEL } from '../core/settings.js';
import { copilotServers } from '../connections/index.js';
import { GUARDED, blockedEvent, bothNames, copySkills, describeArguments, short, toolLabel, writeAgentFile } from './common.js';

const TOOLS = { read: ['read', 'search'], write: ['edit'], shell: ['execute'], web: ['web'] };

export const copilot = {
  id: 'copilot',
  label: 'GitHub Copilot CLI',
  binary: 'copilot',
  modelRequired: true,
  models: [COPILOT_MODEL],
  install: { command: 'npm install -g @github/copilot', signIn: 'copilot login', docs: 'https://docs.github.com/copilot/how-tos/copilot-cli' },

  prepare({ agent, skills, connections, model, stepDir, cwd, readable, writable, limits, guarded, project }) {
    const config = ensureDir(path.join(stepDir, 'private', 'copilot'));
    const trusted = Boolean(project?.needsApproval && project.approved);
    const projectServers = trusted ? project.servers.map((server) => server.name) : [];
    const servers = [...new Set([...Object.keys(connections.mcpServers), ...connections.copilotServers, ...projectServers])];
    writeAgentFile(path.join(config, '.github/agents/hearth-step.agent.md'), {
      name: 'hearth-step', description: agent.description || agent.name,
      tools: [...agent.permissions.flatMap((permission) => TOOLS[permission]), ...(skills.length || project?.skills.length ? ['skill'] : []), ...(project?.agents.length ? ['agent'] : []), ...servers.map((name) => `${name}/*`)],
    }, agent.instructions);
    copySkills(skills, path.join(config, '.github/skills'));
    const usageFile = path.join(stepDir, 'usage.json');
    const args = [
      '-C', cwd, '--agent', 'hearth-step', '--add-dir', config, '--model', model, '--output-format', 'json', '--usage-output-file', usageFile,
      '--no-ask-user', '--disable-builtin-mcps', '--no-auto-update',
      // Copilot has no way to load a project's instructions without the user's own ones.
      ...(project ? [] : ['--no-custom-instructions']), ...(trusted ? ['--trust-folder'] : []),
    ];
    for (const folder of [...readable, ...writable]) args.push('--add-dir', folder);
    if (agent.permissions.includes('read')) args.push('--allow-tool', 'read');
    if (agent.permissions.includes('write')) for (const folder of bothNames([cwd, ...writable])) args.push('--allow-tool', `write(${folder.replaceAll('\\', '/').replace(/[[*?]/g, '[$&]')}/**)`);
    if (agent.permissions.includes('shell')) args.push('--allow-tool', 'shell');
    if (guarded) for (const command of GUARDED.keys()) args.push('--deny-tool', `shell(${command}:*)`);
    if (agent.permissions.includes('web')) args.push('--allow-all-urls');
    for (const name of servers) args.push('--allow-tool', name);
    // Tool servers from the user's own Copilot settings load by default; only assigned ones may stay.
    const unwanted = new Set([...copilotServers(), ...(project && !trusted ? project.servers.map((server) => server.name) : [])]);
    for (const name of unwanted) if (!servers.includes(name)) args.push('--disable-mcp-server', name);
    if (Object.keys(connections.mcpServers).length) {
      const file = path.join(config, 'mcp.json');
      const mcpServers = Object.fromEntries(Object.entries(connections.mcpServers).map(([name, server]) => [name, { ...server, type: server.type === 'stdio' ? 'local' : server.type, tools: ['*'] }]));
      writeFileAtomic(file, JSON.stringify({ mcpServers }));
      args.push('--additional-mcp-config', `@${file}`);
    }
    if (limits.credits) args.push('--max-ai-credits', String(limits.credits));
    return { args, env: {}, usageFile };
  },

  createParser({ usageFile } = {}) {
    const state = { model: '', final: '', error: '', denied: [], calls: new Map(), premiumRequests: undefined, exitCode: undefined, sawResult: false };
    return {
      line(raw) {
        let event;
        try { event = JSON.parse(raw); } catch { return raw.trim() ? [{ type: 'log', text: raw }] : []; }
        const data = event.data ?? {};
        switch (event.type) {
          case 'session.start':
            state.model = data.selectedModel ?? '';
            return [];
          case 'assistant.message':
            state.model = data.model || state.model;
            if (!data.content?.trim()) return [];
            state.final = data.content;
            return [{ type: 'message', text: data.content }];
          case 'tool.execution_start': {
            const title = data.mcpServerName ? `Used ${data.mcpServerName}: ${data.mcpToolName ?? data.toolName}` : toolLabel(data.toolName ?? 'a tool');
            state.calls.set(data.toolCallId, title);
            return [{ type: 'tool', title, text: describeArguments(data.arguments) }];
          }
          case 'tool.execution_complete': {
            const title = state.calls.get(data.toolCallId) ?? 'Tool';
            const text = data.result?.content ?? data.error?.message ?? '';
            if (data.success) return text ? [{ type: 'tool_result', title, text: short(text) }] : [];
            if (/^Permission denied/i.test(data.error?.message ?? text) || /denied/i.test(data.error?.code ?? '')) {
              // Copilot names the rule that stopped it.
              const blocked = blockedEvent(/`shell\((.+?):\*\)`/.exec(data.error?.message ?? text)?.[1]);
              if (blocked) return [blocked];
              state.denied.push(title);
              return [{ type: 'denied', title, text: short(text) }];
            }
            return [{ type: 'tool_error', title, text: short(data.error?.message ?? text) }];
          }
          case 'session.error':
            state.error = data.message ?? 'Copilot reported an error.';
            return [{ type: 'error', text: state.error }];
          case 'result':
            state.sawResult = true;
            state.exitCode = event.exitCode;
            state.premiumRequests = event.usage?.premiumRequests;
            return [];
          default: return [];
        }
      },
      finish({ code, stderr }) {
        const usage = { model: state.model };
        if (state.premiumRequests !== undefined) usage.premiumRequests = state.premiumRequests;
        try {
          const file = JSON.parse(fs.readFileSync(usageFile, 'utf8'));
          for (const { usage: tokens } of Object.values(file.modelMetrics ?? {})) {
            usage.inputTokens = (usage.inputTokens ?? 0) + (tokens?.inputTokens ?? 0);
            usage.outputTokens = (usage.outputTokens ?? 0) + (tokens?.outputTokens ?? 0);
          }
          if (file.totalNanoAiu) usage.credits = file.totalNanoAiu / 1e9;
        } catch { /* the usage file is optional */ }
        let error = '';
        if (code !== 0 || state.exitCode) error = explain(state.error || stderr.trim() || `Copilot stopped with code ${code}.`);
        else if (!state.sawResult) error = 'Copilot stopped before it finished. The full log may say why.';
        else if (state.error && !state.final) error = explain(state.error);
        return { error, final: state.final, denied: state.denied, usage };
      },
    };
  },
};

function explain(message) {
  const text = message.slice(0, 600);
  if (/No supported model|model .*not (available|supported)|unknown model/i.test(text)) return `Copilot can't use the chosen model. Pick another one in Settings, or on the agent or step if it has its own. (${text})`;
  if (/not (logged|signed) in|authenticat|No authentication|401/i.test(text)) return `Copilot isn't signed in. Run “copilot login” in a terminal, then run this again. (${text})`;
  return text;
}
