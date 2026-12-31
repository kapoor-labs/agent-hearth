# Let agents improve a project

A lead agent looks through your project and picks up to three improvements. A developer builds them, a tester checks them, and the lead approves the work or sends it back. You get a Git branch to keep or throw away.

You need:

- [Node.js 24](https://nodejs.org) or newer, and Git
- [Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) or [Claude Code](https://code.claude.com/docs), signed in

## 1. Get a project

Tidepool is a small sample app with plenty to improve. Run these one at a time:

```sh
git clone --depth 1 https://github.com/kapoor-labs/agent-hearth hearth-examples
cp -R hearth-examples/examples/tidepool tidepool
cd tidepool
git init
git add .
git commit -m "Start"
```

You can use a Git project of your own instead, as long as it has at least one commit. The agents will run its commands as you, so choose code you trust.

## 2. Start Hearth

```sh
npx agent-hearth
```

Hearth opens in your browser. Under **Check what your agents run on**, press **Test** next to the CLI you use, and wait until it says it's working.

## 3. Choose the project and a limit

Find **Continuous improvement** in the list of examples and press **Use this**. Then press **Edit** and go down to **Folder, limits and other options**:

- **Folder to work in:** choose the `tidepool` folder.
- **Copilot credit limit per run:** enter `200`. On Claude Code there's a cost limit instead. Without a limit, a run on a large project can use a lot of your plan.

If your own project needs its packages installed first, put that command in **Set up the copy with**, for example `npm ci`. Tidepool doesn't need it.

![The options for the automation, with the tidepool folder chosen and Work in a separate copy ticked](../media/tutorial-improve-setup.png)

## 4. Run it

Press **Save and run**. The lead plans first, then the rounds begin. You can watch, or close the window and come back later. Your own files don't change, because the agents work in a separate copy.

When we ran it on Tidepool, it took 4 minutes and used 111 Copilot credits. Claude Opus 5.6 was the lead, and Claude Sonnet 5.5 built and tested. The lead chose these:

- an Undo button after you delete a board
- a search that ignores capitals and looks at tags too
- keyboard focus that keeps its place when you tick or add a card

It was approved after one round, with nine new tests. Your run will be different, because the lead decides for itself.

## 5. Read what happened

![The finished run. It needs your review, because nobody has checked the changes in a real browser](../media/tutorial-improve-result.png)

Ours ended as **Needs your review**. The tests passed, but no agent had opened the page in a browser, and the summary says so. Look for **Please check yourself** in yours.

Choose a round to see who did what. The review lists each thing the lead checked. When a round is sent back, the review says what has to change.

![Round 1, with the build, test and review steps. The review is approved, with 10 of 10 checks passed](../media/tutorial-improve-round.png)

## 6. Try the changes

The run page shows the name of the branch. In the `tidepool` folder, switch to it and start the app:

```sh
git switch <the branch name>
npm start
```

Open http://localhost:4300 and go through the list under **Please check yourself**. We did, and all three improvements worked.

## 7. Keep them, or not

Stop the app with Ctrl+C and go back to your own branch:

```sh
git switch -
```

To keep the changes:

```sh
git merge <the branch name>
```

To throw them away:

```sh
git branch -D <the branch name>
```

## 8. Make it a habit

Once you trust the results on a project of yours, open the automation and press **Edit**:

- **Get a pull request.** Tick **Open a pull request when it's done**. The project must be on GitHub, with the [`gh`](https://cli.github.com) tool signed in. Hearth never merges it.
- **Run it on a schedule.** Every week is a good start, so you have time to review each result.
- **Use another model.** In **Library**, open the **Developer** or **Tester** and choose its model. With Copilot CLI, that can be a model on this computer, which uses no credits. Smaller models may need more rounds.

If it stops without approval, the run says why, and the branch is still there. [How loops work](../loops.md) explains every way a run can end.

Next, [build a feature you describe](build-a-feature.md).
