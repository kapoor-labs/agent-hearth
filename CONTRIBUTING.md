# Contributing to Hearth

You don't need a paid model account to contribute. Docs, bug fixes, tests, and reports from real Windows or Claude Code runs all help.

## Pick something to work on

- Browse [good first issues](https://github.com/kapoor-labs/agent-hearth/labels/good%20first%20issue) or [issues asking for help](https://github.com/kapoor-labs/agent-hearth/labels/help%20wanted). Leave a note if you're starting so two people don't do the same work.
- For a bug, [open an issue](https://github.com/kapoor-labs/agent-hearth/issues/new) with the Hearth version, OS, Node version, and CLI and version if relevant. Include the smallest steps to reproduce it and what you expected versus what happened.
- For a larger change, open an issue first to agree on scope. Report potential security issues [privately](SECURITY.md).

Never attach raw credentials, private access links, private prompts or code, or unredacted logs. Share only the lines needed to explain the problem.

## Run Hearth from source

Fork and clone [the repository](https://github.com/kapoor-labs/agent-hearth), then open a terminal in the checkout. You need Git and [Node.js 24 or newer](https://nodejs.org/). Hearth supports macOS and Windows. There's nothing to install or build.

Use a fresh Hearth home so you don't touch your real library or history. These commands use port 4180; choose another unused port if needed.

**macOS**

```sh
export HEARTH_HOME="$(mktemp -d)"
npm start -- --port 4180
```

**Windows (PowerShell)**

```powershell
$env:HEARTH_HOME = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("hearth-dev-" + [guid]::NewGuid()))).FullName
npm start -- --port 4180
```

No CLI sign-in is needed to explore the app or run scripts. To run real agent steps, install and sign in to Copilot CLI or Claude Code. If you enable a test schedule or save a test connection, turn it off or delete it in Hearth before discarding the temporary home.

## Test and open a pull request

1. Keep the change focused. Read [AGENTS.md](AGENTS.md) for the layout and project rules, including keeping Hearth dependency-free.
2. Run `npm test`. It uses stand-in CLIs and isolated test data. If you change the native scheduler or secret store, also run `npm run test:live` on a supported OS. That test uses the real scheduler and secret store.
3. Update any affected docs. If you change the API used by the browser, update the [demo's response](site/demo/server.js) too.
4. Open a pull request against `main`. Link the issue, explain what changed and why, and say how you checked it, including the OS or real CLI if relevant. For visible changes, a screenshot with sample data helps.
