# Hearth

**Give your agents a routine.** Hearth is a free app for your own Mac or Windows PC. Build automations from agents, skills and scripts, run them on a schedule with GitHub Copilot CLI or Claude Code, and see what each run did.

[Try the demo](https://kapoor-labs.github.io/agent-hearth/demo/) · [Build your first automation](https://kapoor-labs.github.io/agent-hearth/tutorial/) · [Website](https://kapoor-labs.github.io/agent-hearth/)

![A tour of Hearth: what needs you today, building an automation from a script and an agent, running one live, reading its result, and the history of one that keeps finding nothing](https://raw.githubusercontent.com/kapoor-labs/agent-hearth/main/docs/media/hearth.gif)

*The real app, with made-up data.*

## Start it

```sh
npx agent-hearth
```

Hearth opens in your browser. You need [Node.js 24](https://nodejs.org) or newer. To run agents you also need [Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) or [Claude Code](https://code.claude.com/docs), signed in. Automations made only of scripts need neither.

You can also get a copy from GitHub and start it without npm:

```sh
git clone https://github.com/kapoor-labs/agent-hearth
node agent-hearth/bin/hearth.js
```

You can close the window afterwards. Schedules belong to macOS or Windows, so they carry on while you're signed in.

## Know if it was worth running

An automation can finish without errors every day and still find nothing. Hearth keeps the two apart: did it work, and was it any use? When one keeps coming back empty, it tells you.

![The page for an automation called Speaker calls. It says the last 6 runs found nothing, and a chart shows it found something in 1 of its last 30 runs](https://raw.githubusercontent.com/kapoor-labs/agent-hearth/main/docs/media/history.png)

## What you can do

- **Build it on a page.** Write agents, skills and scripts in the browser, try each one on its own, or import the agents and skills you already have.
- **Mix scripts and agents.** Let a script fetch and check, and use an agent only when there's something to think about. A script can end the run before the agent costs you anything.
- **Schedule it.** Every few minutes, hourly, daily, on chosen weekdays or monthly. You can skip only the next run.
- **Follow a run live.** See each tool call and message, cancel the run, skip a step, run it again, or continue a failed run from the step that failed. Every step keeps its log, result and files.
- **Find past results.** Search runs by name, error or anything in their results.
- **Connect your tools.** Add email, MCP tool servers and API keys, each with a test button.
- **Repeat until it's right.** One agent does the work, another tests it and a third reviews it, for up to 15 rounds. See [below](#improve-a-project-or-build-features).
- **Pick the CLI for each step.** One step can run on Copilot CLI and the next on Claude Code.

## Improve a project, or build features

Two examples work on a Git project of yours, with three agents. A **lead** writes the plan, a **developer** builds it, and an independent **tester** checks it. Then the lead reviews the work and sends it back until everything passes.

- **Continuous improvement** decides for itself what to do next, and picks up to three improvements in each run.
- **Build features** builds what you ask for. Choose **Run now**, choose the project folder and describe the features. It works until every requirement is met.

Both follow the same rules:

- **Your files stay as they are.** Each run works in its own copy of the project, on a new Git branch. Nothing is merged or pushed. Changes you haven't committed aren't included.
- **Approval needs passing tests.** If the tester finds a problem or gives no clear result, there is another round, even if the lead approves. If you skip the test yourself, the lead decides alone.
- **You see every round.** The run shows what the developer and the tester changed, what passed, and what the lead asked for.
- **It stops by itself.** It ends when the work is approved, after 15 rounds, when two rounds in a row change nothing, or at your time or credit limit.
- **The developer and tester can be free.** Hearth offers the models on this computer that Copilot CLI is set up to use, for example from LM Studio. The steps run one at a time, so if both use the same model, only one has to be loaded. The lead can stay on a stronger model.

To start, add either one from **Examples** on the Automations page. For Continuous improvement, also choose the project folder under **Folder, limits and other options**. You can add a repeat with a tester to your own automations too, with **Add a repeat**.

### The project's own setup

Agents also follow the setup in the project they work on:

- **Instructions, skills and agents** are used straight away, for example `AGENTS.md`, `CLAUDE.md`, and the skills and agents in `.github` or `.claude`. With Copilot CLI, your personal Copilot instructions and skills apply too.
- **Tool servers and hooks** can start programs on your computer, so they stay off until you allow them. Hearth shows you the commands first, and asks again if they change.

You can switch this off for any automation. The agents can edit files and run commands as you. The copy protects your files from ordinary edits, but it isn't a locked box, so use this on projects whose code you trust.

## Safety

- There is no Hearth account, server or tracking. Your agents still use Copilot or Claude, under your own plan.
- Hearth listens only on this computer, and only the browser it opened can use it.
- To reach it from your phone or another computer, put an https address with its own sign-in in front of it, for example Cloudflare Tunnel with Cloudflare Access, and add that address under **Settings**, **Web address**. Each device also needs the private link that `hearth` prints.
- Agents can only read files until you allow more. Scripts run as you, with your access, so treat them like any program you run.
- Passwords and keys go in macOS Keychain, or are encrypted for your Windows account. They are never shown again and are removed from logs.
- Result emails go only to addresses you approved. For a project, they name the branch that has the changes.
- Hearth has no npm dependencies.

Everything else is plain files in `~/Library/Application Support/Hearth` or `%LOCALAPPDATA%\Hearth`.

## Writing a script

Scripts can be Node.js, Python, Bash or PowerShell. Hearth gives them these environment variables:

| Variable | What it is |
|---|---|
| `HEARTH_INPUT_<NAME>` | One of the script's inputs |
| `HEARTH_INPUT_DIR` | Results of earlier steps |
| `HEARTH_OUTPUT_DIR` | Put files here. `result.md` is passed on as the step's result; without it, the printed text is used |
| `HEARTH_STATE_DIR` | A folder that is kept between runs |
| `HEARTH_OUTCOME_FILE` | Write the outcome here as JSON (optional) |
| `HEARTH_RUN_ID` | This run's id |

The outcome looks like this. `outcome` is `results`, `nothing` or `review`; `stop: true` ends the run early as a success.

```json
{ "outcome": "results", "summary": "Found 3 new files.", "metrics": { "new files": 3 }, "stop": false }
```

The [tutorial](https://kapoor-labs.github.io/agent-hearth/tutorial/) has a complete example.

## Command line

From your copy of the repository:

```sh
node bin/hearth.js list               # your automations
node bin/hearth.js run <automation>   # run one now and wait
node bin/hearth.js run build-features --folder ~/projects/shop --requirements @features.md
node bin/hearth.js cancel <run>
node bin/hearth.js status             # what is running, and whether schedules are in place
```

To remove Hearth, switch off or delete your automations first, so that nothing stays scheduled. Delete your connections to clear their saved passwords.

## What has been tested

Hearth is new, so here is exactly what has run:

| | Tested with |
|---|---|
| macOS and Copilot CLI | The real tool, including real scheduled runs |
| Continuous improvement and Build features | Three real runs on macOS with Copilot CLI, all on very small projects: Claude Opus 5.6 as the lead and one free model in LM Studio as both developer and tester. One run of each was approved in round 1. In a third, building features, we undid part of the developer's work on purpose: the tester caught it, the lead sent it back, and round 2 was approved. Longer runs, runs with Claude Code and runs on Windows have only been tested with stand-ins |
| A project's own setup | On macOS with Copilot CLI: instructions, a skill and an agent were used, and a tool server and a hook ran only after they were allowed. `git push` was refused |
| Windows | Automatic tests on a GitHub Windows machine, including a job started by Task Scheduler. Not yet used day to day, or with the real Copilot CLI or Claude Code |
| Claude Code | A stand-in that follows its documentation, not yet the real tool |

If something doesn't work for you, please [report it](https://github.com/kapoor-labs/agent-hearth/issues).

## Contribute

```sh
git clone https://github.com/kapoor-labs/agent-hearth.git
cd agent-hearth
npm start
npm test
```

There is nothing to install or build. [AGENTS.md](AGENTS.md) explains the layout and the rules, for people and for agents.

## Licence

[MIT](LICENSE). Hearth isn't made by or linked with GitHub or Anthropic.
