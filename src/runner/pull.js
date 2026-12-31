import os from 'node:os';
import { update } from '../core/db.js';
import { findExecutable, stepEnvironment } from '../core/environment.js';
import { capture } from '../core/exec.js';
import { git } from './worktree.js';

const MAX_BODY = 60_000;

/** Reads the host and owner/name from an address such as https://github.com/me/app.git or git@github.com:me/app.git. */
export function parseRemote(address) {
  const found = /^(?:[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/|(?:[^@/]+@)?([^/:]+):(?!\/))([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(address.trim());
  return found && { host: found[1] ?? found[2], name: `${found[3]}/${found[4]}` };
}

async function remoteOf(repo, branch) {
  const own = branch && await git(repo, ['config', `branch.${branch}.remote`], { ok: [0, 1] });
  const remote = own && own !== '.' ? own : 'origin';
  // The address may be written with one of the user's own shortcuts, which only Git can expand.
  const found = parseRemote(await git(repo, ['config', `remote.${remote}.url`], { ok: [0, 1] })) ?? parseRemote(await git(repo, ['remote', 'get-url', remote], { ok: [0, 2, 128] }));
  if (!found) throw new Error('This project isn’t connected to a GitHub repository, so a pull request can’t be opened.');
  return { remote, ...found };
}

function findGh() {
  const env = { ...stepEnvironment(), GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
  const command = findExecutable('gh', env);
  if (!command) throw new Error('Opening a pull request needs GitHub’s command line tool. Install it from cli.github.com, then run “gh auth login”.');
  return { command, env };
}

/** The branch to open the pull request against, and its newest commit on GitHub. */
async function fetchBase(repo, remote, baseBranch) {
  const listed = await git(repo, ['ls-remote', '--symref', remote, 'HEAD', ...(baseBranch ? [`refs/heads/${baseBranch}`] : [])]);
  const base = baseBranch && listed.includes(`\trefs/heads/${baseBranch}`) ? baseBranch : /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(listed)?.[1];
  if (!base) throw new Error('The GitHub repository has no branch to open a pull request against.');
  await git(repo, ['fetch', '--quiet', '--no-tags', remote, `refs/heads/${base}`]);
  return { base, latest: await git(repo, ['rev-parse', 'FETCH_HEAD']) };
}

/**
 * Checks before a run spends anything that a pull request can be opened from this folder.
 * Returns the commit on GitHub to start from when the user's folder is only behind it, or null.
 */
export async function preparePull(folder) {
  const gh = findGh();
  const baseBranch = await git(folder, ['branch', '--show-current']);
  const { remote, host, name } = await remoteOf(folder, baseBranch);
  const seen = await capture(gh.command, ['repo', 'view', `${host}/${name}`, '--json', 'viewerPermission', '--jq', '.viewerPermission'], { cwd: folder, env: gh.env, timeout: 30_000 });
  if (seen.code === 4) throw new Error('GitHub’s command line tool isn’t signed in, so a pull request can’t be opened. Run “gh auth login” in a terminal.');
  if (seen.code === 0 && !['ADMIN', 'MAINTAIN', 'WRITE'].includes(seen.stdout.trim())) throw new Error(`Your GitHub account can’t push to ${name}, so a pull request can’t be opened.`);
  const { latest } = await fetchBase(folder, remote, baseBranch);
  const head = await git(folder, ['rev-parse', 'HEAD']);
  const behind = head !== latest && await git(folder, ['merge-base', head, latest], { ok: [0, 1] }) === head;
  return behind ? latest : null;
}

/** Uses the heading of the last step's text as the title, and leaves this computer's folders out. */
export function describePull({ text, copy, name, runId, note }) {
  const heading = /^#\s+(.+)$/m.exec(text);
  const isFirst = heading && !text.slice(0, heading.index).trim();
  const title = (isFirst ? heading[1] : name).replace(/[*`]/g, '').replace(/^summary:\s*/i, '').trim();
  let body = isFirst ? text.slice(heading.index + heading[0].length) : text;
  for (const [folder, short] of [[copy.root, '.'], [copy.repo, '.'], [os.homedir(), '~']]) body = body.replaceAll(folder, short);
  return {
    title: (title.charAt(0).toUpperCase() + title.slice(1)).slice(0, 200) || name,
    body: [note, body.trim().slice(0, MAX_BODY), `Opened by the Hearth automation “${name}”, run ${runId}.`].filter(Boolean).join('\n\n'),
  };
}

/** Pushes the finished branch and opens a pull request for it. Throws a plain reason when it can't. */
export async function openPull({ copy, name, runId, text, draft, note }) {
  const gh = findGh();
  const { remote, host, name: repository } = await remoteOf(copy.repo, copy.baseBranch);
  const { base, latest } = await fetchBase(copy.repo, remote, copy.baseBranch);

  // Work the user committed but never pushed is theirs to publish.
  const unpushed = Number(await git(copy.repo, ['rev-list', '--count', `${latest}..${copy.origin ?? copy.base}`]));
  if (unpushed) throw new Error(`Your project has ${unpushed} ${unpushed === 1 ? 'commit that isn’t' : 'commits that aren’t'} on GitHub’s “${base}” branch yet, and the pull request would have included ${unpushed === 1 ? 'it' : 'them'}. Push your own work first, then push this branch.`);

  await git(copy.repo, ['push', '--quiet', remote, `refs/heads/${copy.branch}:refs/heads/${copy.branch}`]);
  copy.pushed = true;
  update('runs', { id: runId }, { copy });
  const { title, body } = describePull({ text, copy, name, runId, note });
  const made = await capture(gh.command, ['pr', 'create', '--repo', `${host}/${repository}`, '--head', copy.branch, '--base', base, '--title', title, '--body-file', '-', ...(draft ? ['--draft'] : [])], { cwd: copy.repo, env: gh.env, input: body, timeout: 120_000 });
  const url = /https:\/\/\S+\/pull\/\d+/.exec(made.stdout)?.[0];
  if (made.code !== 0 || !url) throw new Error(`The branch was pushed, but GitHub’s tool said: ${(made.stderr || made.stdout || 'nothing').trim().slice(-400)}`);
  copy.pull = { url, draft: Boolean(draft), base };
  update('runs', { id: runId }, { copy });
  return copy.pull;
}
