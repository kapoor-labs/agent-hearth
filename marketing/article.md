---
title: My scheduled agent never failed, and never found anything
published: false
tags: ai, automation, opensource, productivity
cover_image: https://kapoor-labs.github.io/agent-hearth/media/social.png
---

I had an agent on a daily schedule. It searched, filtered, and wrote me a report. It never failed. It also never found anything I could use, and I only worked that out by reading the reports.

Schedulers answer one question: did it run? With agents you need a second one: was it any use? An agent that finds nothing still finishes cleanly, still writes a confident summary, and still costs money.

I built [Hearth](https://github.com/kapoor-labs/agent-hearth) around those two questions. It's a free app that runs on your own Mac or Windows PC and schedules agents through Copilot CLI or Claude Code. Here is what I learned from making it.

## Record whether a run was useful

Every run in Hearth has a status and an outcome. The status says whether it worked. The outcome is "found something", "nothing to report" or "needs your review".

![An automation that found something in 1 of its last 30 runs](https://kapoor-labs.github.io/agent-hearth/media/history.png)

Every run in this example (the data is made up) finished without failing, and only 1 of 30 found anything. A normal scheduler would show 30 green ticks. Hearth says the last six runs found nothing, and suggests changing it, running it less often, or pausing it.

## Let a script go first

Most of what I wanted an agent to do each morning began with something a script does better: fetch a list, and remove what I've already seen.

So an automation is a list of steps, and each step is a script or an agent. A script can end the run early:

```js
const outcome = stories.length
  ? { outcome: 'results', summary: `${stories.length} new stories.` }
  : { outcome: 'nothing', summary: 'No new stories.', stop: true };
fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify(outcome));
```

If there's nothing new, the agent never starts. The run takes under a second and uses no credits.

## Assume nobody is watching

When you use an agent yourself, it can ask before it does something risky. At 8 in the morning there's nobody to ask.

In Hearth, an agent can only read files until you allow more, and anything you haven't allowed is refused. Results can only be emailed to addresses you've approved. Agents also read text from the web, so the less they're allowed to do, the less a hostile page can make them do.

## Let the operating system keep time

Hearth has no background service of its own. It gives each schedule to launchd on a Mac, or Task Scheduler on Windows. You can close the app, and the runs still happen while you're signed in.

## Where it stands

It's an early version. I've used it on macOS with Copilot CLI, including real scheduled runs. Claude Code support follows its documentation, but has only been tested against a stand-in. The [README](https://github.com/kapoor-labs/agent-hearth#what-has-been-tested) keeps an exact list.

- [Try the demo](https://kapoor-labs.github.io/agent-hearth/demo/) in your browser, with made-up data
- [Build your first automation](https://kapoor-labs.github.io/agent-hearth/tutorial/) in about 15 minutes
- [Read the code](https://github.com/kapoor-labs/agent-hearth), under the MIT licence

If you have an agent on a schedule already, check its last ten runs. How many were any use?
