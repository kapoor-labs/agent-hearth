---
title: I let agents improve the tool that runs them
published: false
tags: ai, automation, opensource, productivity
cover_image: https://kapoor-labs.github.io/agent-hearth/media/social.png
---

I made [Hearth](https://github.com/kapoor-labs/agent-hearth), a free app that runs coding agents in loops and on schedules, on your own computer. Then I pointed it at its own code.

Here is what came back, what it cost, and what went wrong.

## Don't let an agent mark its own work

Ask an agent to build something and check it, and it will usually tell you it's fine. So Hearth splits the job:

1. A **lead** writes the plan.
2. A **developer** builds it.
3. A **tester** checks it.
4. The **lead** looks at the work and the test results, then approves it or sends it back.

If the tester finds a problem, there's another round, even if the lead approves.

![Round 1 needed changes because a test failed. Round 2 was approved](https://kapoor-labs.github.io/agent-hearth/media/loop.png)

*The real app, with made-up data.*

It all happens in a separate copy of the project, on a new branch. Hearth can open a pull request, but it never merges one.

## What came back

| Automation and project | Time | Result | Credits | Pull request |
|---|---|---|---|---|
| Continuous improvement, on Hearth | 63 min | 3 improvements, 8 new tests | 284 | [#1](https://github.com/kapoor-labs/agent-hearth/pull/1) |
| Continuous improvement, on a search widget | 55 min | 3 improvements, 26 new tests | 165 | [#27](https://github.com/kapoorlabs/kiara-site-search/pull/27) |
| Build features, on Hearth | 42 min | 1 feature, built but not approved | 244 | [#2](https://github.com/kapoor-labs/agent-hearth/pull/2) |

"Continuous improvement" decides for itself what to do. On Hearth, it noticed that a skipped run could hide an earlier failure, and that search didn't look inside results. It fixed both, and added a way to continue a failed run.

The lead was Claude Opus 5.6. The developer and the tester used a free model in LM Studio on the same Mac, so all the credits are the lead's. Reading and judging takes the stronger model. The building could be done by a small one, with someone checking.

## What went wrong

**Nobody had seen it work.** The third run was meant to add one button. Its agents weren't allowed to open a browser, so they could test the code but not click the button. The lead refused to approve it, three times. After two rounds that changed nothing, Hearth stopped and opened a draft that said: "The button is built, but nobody has seen it work in a browser."

I think that's the right answer, and it cost 244 credits to get it. I had another agent do the checks in a browser afterwards, and the button worked.

**A tester stopped a program it hadn't started.** It wanted a port that another program was using, saw that the program came from a different folder, and stopped it anyway. Every agent is now told never to stop a program it didn't start. That's a rule, not a lock. The agents that build can run commands as you, so use this on code you trust.

**Instructions that couldn't work.** A summary told me how to try the result, using a folder that Hearth deletes when the run ends. The agents had no way to know that. Now they're told.

**The last part needed help.** For the first two runs, I had another agent, outside Hearth, open the pull requests and finish the checks. Hearth can now open them itself. Reading them is still my job.

## Ask whether it was worth it

I also had an agent on a daily schedule. It never failed, and it never found anything I could use. I only worked that out by reading its reports.

So Hearth keeps two answers for each run: did it work, and was it any use?

![An automation that found something in 1 of its last 30 runs](https://kapoor-labs.github.io/agent-hearth/media/history.png)

In this made-up example, a normal scheduler would show 30 green ticks. Hearth says the last six runs found nothing, and suggests changing it, running it less often, or pausing it.

## Try it

- [Click through a loop](https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop) in your browser, with made-up data
- [Run one on a sample project](https://kapoor-labs.github.io/agent-hearth/tutorial/improve-a-project/), or on your own
- [Read the code](https://github.com/kapoor-labs/agent-hearth), under the MIT licence

It's an early version. I've used it on macOS with Copilot CLI. Claude Code support follows its documentation, but has only been tested against a stand-in. The [README](https://github.com/kapoor-labs/agent-hearth#what-has-been-tested) keeps an exact list.

If you run it on your own project, I'd like to see the pull request, especially if it went wrong.
