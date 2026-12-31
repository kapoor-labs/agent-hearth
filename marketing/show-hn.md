# Show HN

Rewrite this in your own words before posting. Hacker News asks people not to post generated text.

**Title:** Show HN: Hearth – Run Copilot CLI and Claude Code in a build, test, review loop

**URL:** https://github.com/kapoor-labs/agent-hearth

**First comment:**

An agent that checks its own work is easily satisfied. Hearth is a local web app that splits the job: a lead plans, a developer builds, a tester checks, and the lead approves the work or sends it back.

I ran it on its own code. The first pull request is here, with 3 improvements and 8 new tests, in 63 minutes and 284 Copilot credits: https://github.com/kapoor-labs/agent-hearth/pull/1

How it works:

- Each run works in a separate copy of the project, on a new branch. It can open a pull request, but never merges.
- A loop ends when the work is approved, after 15 rounds, when two rounds in a row change nothing, or at your time or credit limit. If it wasn't approved, it says so.
- Each step has its own CLI and model. In my runs the lead was Claude Opus, and the developer and tester used a free model in LM Studio.
- It also runs scripts and agents on a schedule, through launchd or Task Scheduler. It tells you when an automation keeps finding nothing.
- Definitions are plain files, history is in SQLite, and there are no npm dependencies.

What to know first: the agents that build can run commands as you, and the separate copy isn't a sandbox. In one run the tester stopped a program it hadn't started, to get its port. I added a rule against that, but a rule is all it is. Use it on code you trust.

I've used it on macOS with Copilot CLI. Claude Code support follows the docs but has only been tested against a stand-in. The README says exactly what has been tested.

You can click through a loop with made-up data, without installing anything: https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop

I'd like to know what would stop you from running this on your own project.
