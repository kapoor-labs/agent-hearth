# Reddit

Possible places: r/ClaudeAI, r/GithubCopilot, r/selfhosted. Read each one's rules on self-promotion first, and don't post the same text to several on one day.

## r/GithubCopilot

**Title:** I made a free, open source app to schedule Copilot CLI agents on your own Mac or PC

I wanted Copilot CLI to do a few things for me every morning, and to know afterwards whether they were worth doing. So I made Hearth.

You build an automation from scripts and agents in a local web page, pick a schedule, and follow each run live. A script can check whether there's anything new and stop there, so you don't spend credits on an empty run. The history shows how often each automation found something, and the credits it used per run.

It runs on your own computer and uses your own Copilot plan. MIT licence, no dependencies.

Demo with made-up data, nothing to install: https://kapoor-labs.github.io/agent-hearth/demo/
Code: https://github.com/kapoor-labs/agent-hearth

It's early, so I'd like to hear what breaks.

## r/ClaudeAI

**Title:** Free, open source app to schedule Claude Code agents locally, looking for people to test it

Hearth is a local web app where you put scripts and agents in order, schedule them, and see what each run did. Each agent step can run on Claude Code or Copilot CLI.

To be clear about where it stands: I've used it with Copilot CLI. The Claude Code side follows the docs and passes tests against a stand-in, but I haven't run it with the real tool yet. If you try it, I'd like to know what happens.

Agents are read-only until you allow more, and it all runs on your computer.

Demo with made-up data: https://kapoor-labs.github.io/agent-hearth/demo/
Code: https://github.com/kapoor-labs/agent-hearth

## r/selfhosted

**Title:** Hearth: a local app for scheduling AI agents and scripts, with no account or server

Hearth runs on your own Mac or Windows PC and uses launchd or Task Scheduler for the schedule. You put scripts and agents in order, and it keeps the log, result and files of every step. Definitions are plain files, and history is in SQLite.

The agents run through Copilot CLI or Claude Code, so that part does use their cloud. Automations made only of scripts don't. There's no Linux version yet.

Demo with made-up data: https://kapoor-labs.github.io/agent-hearth/demo/
Code (MIT): https://github.com/kapoor-labs/agent-hearth
