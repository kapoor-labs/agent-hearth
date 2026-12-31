# Reddit

Possible places: r/GithubCopilot, r/ClaudeAI, r/selfhosted. Read each one's rules on self-promotion first, and don't post the same text to several on one day.

## r/GithubCopilot

**Title:** I let Copilot CLI agents improve the tool that runs them. Free and open source, and the pull requests are public

I made Hearth, a local app that runs Copilot CLI agents in a loop. A lead plans, a developer builds, a tester checks, and the lead approves the work or sends it back. It works on a separate branch and can open a pull request, but never merges.

I pointed it at its own code. In 63 minutes it made 3 improvements with 8 new tests, for 284 credits: https://github.com/kapoor-labs/agent-hearth/pull/1

Only the lead used credits. The developer and the tester ran on a free model in LM Studio on the same Mac.

You can set a credit limit for each run, and it stops by itself if two rounds in a row change nothing. It also does ordinary schedules, and tells you when an automation keeps finding nothing.

Click through a loop, with made-up data and nothing to install: https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop
Code (MIT): https://github.com/kapoor-labs/agent-hearth

It's early, so I'd like to hear what breaks.

## r/ClaudeAI

**Title:** Free, open source app that loops plan, build, test and review agents. Looking for people to test it with Claude Code

Hearth is a local app that runs coding agents in a loop on your Git project: a lead plans, a developer builds, a tester checks, and the lead approves the work or sends it back. You choose Claude Code or Copilot CLI for each step, so one can check the other's work.

To be clear about where it stands: I've used it with Copilot CLI. The Claude Code side follows the docs and passes tests against a stand-in, but I haven't run it with the real tool yet. If you try it, I'd like to know what happens.

It works on a separate branch, stops at your time or cost limit, and never merges anything. The agents that build can run commands as you, so use it on code you trust.

Click through a loop, with made-up data: https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop
Code (MIT): https://github.com/kapoor-labs/agent-hearth

## r/selfhosted

**Title:** Hearth: a local app that runs coding agents and scripts in loops and on schedules, with no account or server

Hearth runs on your own Mac or Windows PC, and uses launchd or Task Scheduler for schedules. It keeps the log, result and files of every step. Definitions are plain files, history is in SQLite, and it has no npm dependencies.

It comes with two automations for Git projects, where one agent plans, one builds, one tests, and the work goes back until it passes or reaches your limit. You can also put your own scripts and agents in order.

The agents run through Copilot CLI or Claude Code, so that part does use their cloud. With Copilot CLI, you can use a model on your own computer for any agent. Automations made only of scripts don't need either. There's no Linux version yet.

Demo with made-up data: https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop
Code (MIT): https://github.com/kapoor-labs/agent-hearth
