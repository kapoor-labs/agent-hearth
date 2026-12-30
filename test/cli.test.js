import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { hearth, sandbox, until } from './helpers.js';

const box = sandbox();
after(() => box.cleanup());

test('opens on the chosen port, and a second launch reuses it', async () => {
  const port = 20000 + (process.pid % 20000);
  const first = hearth('--no-open', '--port', String(port));
  let shown = '';
  first.child.stdout.on('data', (chunk) => { shown += chunk; });
  try {
    await until(() => shown.includes(`:${port}`), 'Hearth to open');
    const second = await hearth('--port', String(port), '--no-open').done;
    assert.equal(second.code, 0, second.output);
    assert.match(second.output, /already open/);
  } finally { first.child.kill(); await first.done; }
});

test('explains mistakes on the command line', async () => {
  for (const [args, message] of [[['--port', 'tea'], /needs a number/], [['cancel', 'nope'], /no run with that number/], [['cancel'], /no run with that number/], [['run', 'nope'], /no automation called/], [['wat'], /doesn't know/]]) {
    const { code, output } = await hearth(...args).done;
    assert.equal(code, 1, args.join(' '));
    assert.match(output, message);
  }
});
