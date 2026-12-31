# Build a feature you describe

You write what you want and how you'll know it works. A lead agent turns that into a plan, a developer builds it, and a tester checks each requirement. They repeat until every requirement is met, or until they reach a limit.

This uses the sample project from [Let agents improve a project](improve-a-project.md). Do steps 1 and 2 there first, or use a Git project of your own. If you did the whole tutorial, merge its branch or throw it away before you start, so the two don't conflict.

## 1. Add the automation

In Hearth, open **Automations**, choose **Examples**, find **Build features** and press **Use this**.

Press **Edit**, open **Folder, limits and other options**, and set **Copilot credit limit per run** to `200`. On Claude Code there's a cost limit instead. Press **Save**.

## 2. Say what you want

Press **Run now**. Choose the `tidepool` folder, then paste this under **What should be built?**

```text
Let people pin a board.

- Each board has a Pin button. On a pinned board it says Unpin.
- Pinned boards come first. Apart from that, the order stays the same.
- Pins are still there after the page is reloaded.
- Searching works the same for pinned boards.
- The button works with the keyboard, and a screen reader says which board it is for.
- There is a test for the order, and one for pinning and unpinning.
```

![The Start Build features window, with the project folder and the list of requirements](../media/tutorial-feature.png)

Every line is something the tester can check. That matters more than how you word it. "Make pinning nice" can't be checked, but "pinned boards come first" can.

For anything longer, put a document in the project, commit it, and give its file name here.

## 3. Start it

Press **Start**. Ours took 3 minutes and used 82 Copilot credits, with Claude Opus 5.6 as the lead, and Claude Sonnet 5.5 building and testing. We started from the sample as it comes. All six requirements were met in one round.

![The finished run, with the summary and the number of files changed](../media/tutorial-feature-result.png)

The summary has a table with each requirement, whether it's met, and how that was checked. Read the last column. In ours, the keyboard and the screen reader were only checked in the code, so the summary asks you to try them.

Then try the branch and keep it or not, as in steps 6 and 7 of [the first tutorial](improve-a-project.md).

## If it stops without approval

That's the loop doing its job. Open the last review to see what's missing. These are the usual reasons:

- **The agents couldn't check something.** We asked for a button in Hearth itself. The tests passed, but the agents weren't allowed to open a browser, so the lead refused to approve what nobody had seen. If that happens, check it yourself.
- **A requirement was unclear.** Write it so that it can be checked, and run it again.
- **It reached a limit.** Raise it, or ask for less at a time.

The branch is kept, so you can finish the work by hand.

Next, [run something every morning](every-morning.md).
