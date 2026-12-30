# Show HN

Rewrite this in your own words before posting. Hacker News asks people not to post generated text.

**Title:** Show HN: Hearth – Schedule Copilot CLI and Claude Code agents on your own machine

**URL:** https://github.com/kapoor-labs/agent-hearth

**First comment:**

I had an agent automation on a daily schedule. It never failed, and it never found anything useful either. All I could see was that it had run.

So I built Hearth. It's a local web app where you put scripts and agents in order, schedule them, and watch the runs. It records two things for each run: whether it worked, and whether it was any use. If an automation keeps coming back empty, it says so.

How it works:

- launchd or Task Scheduler starts the runs, so nothing of mine has to stay open.
- A script step can end the run before the agent step, so a run with nothing new costs nothing.
- Agents are read-only until you allow more. Anything not allowed is refused, because nobody is there to answer a prompt.
- Definitions are plain files. Run history is in SQLite, using the module built into Node.
- It has no npm dependencies.

It's early. I've used it on macOS with Copilot CLI. Claude Code support follows the docs but has only been tested against a stand-in. The README says exactly what has been tested.

There's a demo with made-up data, so you can look around without installing: https://kapoor-labs.github.io/agent-hearth/demo/

I'd like to know what you'd schedule, and what would stop you from leaving an agent running unattended.
