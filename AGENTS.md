# Working on Hearth

A local web app that creates, schedules and monitors agent automations, running on Copilot CLI or Claude Code. `README.md` says what it does.

## Commands

- `npm start`: open the app. Set `HEARTH_HOME` to a temporary folder to keep your real data and library out of it.
- `npm test`: about 20 seconds, with stand-in CLIs.
- `npm run test:live`: uses this computer's real scheduler and secret store, then removes what it made. Run it after changing `src/scheduler` or `src/connections/secrets.js`.
- `node scripts/build-site.mjs --serve`: build the website and demo, and show them on this computer. `PORT` changes the port
- `node scripts/record-demo.mjs`: retake the film and pictures in `docs/media`, except the tutorial's. Needs the site served, Chrome and ffmpeg.

## Layout

- `src/core`: definitions, settings, SQLite, schedules, paths
- `src/runner`: one process per run; steps, locks, cancel, skip, recovery, redaction, email. `loop.js` holds the rules for repeats, `worktree.js` makes the separate copy of a project, `pull.js` pushes its branch and opens the pull request, `resume.js` continues a failed run from the step that failed, and `project.js` finds the project's own instructions, skills, agents, tool servers and hooks
- `src/harness`: one adapter per CLI. Nothing else may know which CLI is in use. `local.js` finds models that run on this computer
- `src/scheduler`: launchd and Task Scheduler
- `src/connections`: email, MCP, API keys, and where secrets are kept
- `src/server`: local server and JSON API
- `ui`: plain ES modules and CSS, no build step
- `templates`: starter automations. `shared` holds agents that several of them use
- `site`: landing page, and the demo, which is the real `ui` with `site/demo/server.js` answering in place of the server. A new API route needs an answer there too
- `docs/tutorials/`: also published on the website. Print only results from real runs
- `docs/*.md`: reference pages the README links to
- `examples/tidepool/`: the sample project the tutorials use

Definitions are files. SQLite holds only run history, so it can grow and be searched without touching what the user wrote.

## Rules

1. No npm dependencies. Use Node's own modules.
2. The UI, the scheduler and the command line all start runs through the same runner. Runs must work with the app closed.
3. Status and outcome stay separate. A run that worked but found nothing is not a result.
4. Never return, log or put a secret on a command line. Secrets are write-only through the API.
5. Keep every request check in `src/server/index.js`: host, key, `x-hearth` header, origin. The content policy forbids inline scripts and styles.
6. Never schedule an automation that has problems.
7. Tests call `sandbox()` before importing any source file, so import sources dynamically.
8. UI: use the tokens in `ui/app.css`. Icons come with text, targets are 44px, text contrast is at least 4.5:1, and nothing scrolls sideways at 375px. Errors say what happened and what to do, without system codes.
