# Hearth

**Put your coding agents to work. Know if it was worth it.**

Hearth runs Copilot CLI and Claude Code in loops and on schedules, on your own computer, and shows what each run got you.

[![npm](https://img.shields.io/npm/v/agent-hearth)](https://www.npmjs.com/package/agent-hearth) [![Tests](https://github.com/kapoor-labs/agent-hearth/actions/workflows/test.yml/badge.svg)](https://github.com/kapoor-labs/agent-hearth/actions/workflows/test.yml) [![MIT licence](https://img.shields.io/npm/l/agent-hearth)](https://github.com/kapoor-labs/agent-hearth/blob/main/LICENSE)

![A lead agent plans, a developer builds and a tester finds a problem. The lead sends the work back, the second round passes, and Hearth opens a pull request](https://raw.githubusercontent.com/kapoor-labs/agent-hearth/main/docs/media/hearth.gif)

*The real app, with made-up data.*

## Start it

```sh
npx agent-hearth
```

Hearth opens in your browser. It's free, and runs on macOS and Windows. You need [Node.js 24](https://nodejs.org) or newer. To run agents you also need [Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) or [Claude Code](https://code.claude.com/docs), signed in.

[Try the loop in the demo](https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop) · [Tutorials](https://kapoor-labs.github.io/agent-hearth/tutorial/) · [Website](https://kapoor-labs.github.io/agent-hearth/)

## Repeat until it passes

An agent that checks its own work is easily satisfied. Hearth splits the job in three: a **lead** plans, a **developer** builds, and a **tester** checks. Then the lead approves the work, or sends it back for another round.

```mermaid
flowchart LR
  P[Lead plans] --> B[Developer builds] --> T[Tester checks] --> R{Lead reviews}
  R -- Changes needed --> B
  R -- Approved --> D[Branch or pull request]
```

Two automations come ready to use on your own Git project:

- **Continuous improvement** decides for itself what to do next, and makes up to three improvements in each run. [Tutorial](https://kapoor-labs.github.io/agent-hearth/tutorial/improve-a-project/)
- **Build features** builds what you describe, and checks it against each requirement. [Tutorial](https://kapoor-labs.github.io/agent-hearth/tutorial/build-a-feature/)

If the tester finds a problem, there's another round, even if the lead approves. A run ends when the work is approved, after 15 rounds, when two rounds in a row change nothing, or at your time or credit limit. If it ends without approval, Hearth says so.

You can add the same kind of repeat to your own automations. [How loops work](https://github.com/kapoor-labs/agent-hearth/blob/main/docs/loops.md)

## Know if it was worth running

An automation can finish without errors every day and still find nothing. Hearth keeps the two apart: did it work, and was it any use? You see what each run found and what it cost, and Hearth tells you when one keeps coming back empty.

![The page for an automation called Speaker calls. It says the last 6 runs found nothing, and a chart shows it found something in 1 of its last 30 runs](https://raw.githubusercontent.com/kapoor-labs/agent-hearth/main/docs/media/history.png)

## Use the CLI you have

You choose the CLI and the model for each step, so one agent can check another's work with a different model.

| | Copilot CLI | Claude Code |
|---|---|---|
| Agents, skills, schedules and loops | Yes | Yes |
| Uses your existing plan | Yes | Yes |
| Limit for each run | Credits | Cost |
| Models on your own computer | Yes, for example from LM Studio | No |
| Tested with the real tool | Yes | [Not yet](#what-has-been-tested) |

## Hearth improved itself

We ran these loops on our own projects. The work is public, so you can judge it:

| Automation and project | Time | Result | Credits | Pull request |
|---|---|---|---|---|
| Continuous improvement, on Hearth | 63 min | 3 improvements, 8 new tests | 284 | [#1](https://github.com/kapoor-labs/agent-hearth/pull/1) |
| Continuous improvement, on a search widget | 55 min | 3 improvements, 26 new tests | 165 | [#27](https://github.com/kapoorlabs/kiara-site-search/pull/27) |
| Build features, on Hearth | 42 min | 1 feature, built but **not approved** | 244 | [#2](https://github.com/kapoor-labs/agent-hearth/pull/2) |

Claude Opus 5.6 was the lead. The developer and the tester used a free model on the same Mac, so the credits are the lead's.

It didn't all go well:

- **The third run stopped without approval.** Its agents weren't allowed to open a browser, so nobody had seen the new button work. The lead refused to approve it, and Hearth opened a draft that says so. We had another agent do those checks in a browser afterwards, and they passed.
- **A tester stopped a program it hadn't started**, to use its port. Every agent is now told never to do that.
- **The first two needed help at the end** to open the pull requests and finish the checks, from an agent outside Hearth. Hearth can now open them itself.

## Also in the box

- **Schedules** that belong to macOS or Windows, so they run while you're signed in, even with Hearth closed.
- **Scripts and agents together.** A script can fetch and check first, and end the run before an agent costs you anything. [Tutorial](https://kapoor-labs.github.io/agent-hearth/tutorial/every-morning/)
- **Live runs.** See each tool call, cancel, skip a step, or continue a failed run from the step that failed.
- **A library** for agents, skills and scripts. Write them in the browser or import the ones you have.
- **Connections** for email, MCP tool servers and API keys, each with a test button.
- **Results by email**, only to addresses you approved.

## Safety

- **Your files stay as they are.** The two project automations work in a separate copy, on a new Git branch. Changes you haven't committed aren't included.
- **Nothing is ever merged for you.** Hearth pushes a branch only if you turn on pull requests, and the agents aren't allowed to push.
- **New agents can only read files** until you allow more. In the two project automations, agents can also edit files and run commands, as you. The separate copy isn't a locked box, so use them on code you trust.
- **No Hearth account, server or tracking.** Your agents still use Copilot or Claude, under your own plan. Hearth listens only on this computer. [Use it from your phone](https://github.com/kapoor-labs/agent-hearth/blob/main/docs/remote-access.md)
- **Passwords and keys** go in macOS Keychain, or are encrypted for your Windows account.
- **No npm dependencies**, so there is less to trust.

## What has been tested

Hearth is new, so here is exactly what has run:

| | Tested with |
|---|---|
| macOS and Copilot CLI | The real tool, including real scheduled runs |
| The two project automations | Real runs on macOS with Copilot CLI: the ones above, and several on very small projects. In one, we undid part of the developer's work on purpose. The tester caught it, the lead sent it back, and round 2 was approved |
| Windows | Automatic tests on a GitHub Windows machine, including a job started by Task Scheduler. Not yet used day to day, or with the real Copilot CLI or Claude Code |
| Claude Code | A stand-in that follows its documentation, not yet the real tool |

If you use Windows or Claude Code, please [tell us how it went](https://github.com/kapoor-labs/agent-hearth/issues). That's the most useful help right now.

## Command line

```sh
npx agent-hearth list
npx agent-hearth run build-features --folder ~/projects/shop --requirements @features.md
npx agent-hearth status
```

Add an automation in the app first. Then you can run it from here.

[All commands, and how to remove Hearth](https://github.com/kapoor-labs/agent-hearth/blob/main/docs/command-line.md) · [Writing scripts](https://github.com/kapoor-labs/agent-hearth/blob/main/docs/scripts.md)

## Contribute

Start with the [contributor guide](CONTRIBUTING.md) or pick a [good first issue](https://github.com/kapoor-labs/agent-hearth/labels/good%20first%20issue). You don't need a model account to run the automated tests. Docs, bug reports, and firsthand Windows or Claude Code checks are welcome too.

Report security issues [privately](SECURITY.md), not in the public tracker.

## Licence

[MIT](https://github.com/kapoor-labs/agent-hearth/blob/main/LICENSE). Hearth isn't made by or linked with GitHub or Anthropic.
