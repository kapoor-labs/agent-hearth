# How loops work

Two automations come with a loop: **Continuous improvement** and **Build features**. Both work on a Git project of yours, with three agents.

1. The **lead** writes a plan.
2. The **developer** builds it.
3. The **tester** checks it separately.
4. The **lead** reviews the work and the test results, then approves it or writes what must change.

Steps 2 to 4 repeat.

## When it stops

- **It's approved.** The lead approves and the tester found no problem. If the tester finds a problem or gives no clear result, there is another round, even if the lead approves. If you skip the test yourself, the lead decides alone.
- **Two rounds in a row change nothing.**
- **It has done 15 rounds**, or the smaller number you chose.
- **It reaches your limit** for time, Copilot credits or Claude cost.

If it stops without approval, the run says so, and the branch is kept.

## Your files and the branch

Each run works in its own copy of the project, on a new branch. Changes you haven't committed aren't included, and your own files and branch stay as they are. Nothing is merged for you.

The agents can edit files and run commands as you. The copy protects your files from ordinary edits, but it isn't a locked box. For example, the agents are told never to stop a program they didn't start, but nothing prevents it. Use this on projects whose code you trust.

## Pull requests

Turn on **Open a pull request when it's done** under **Folder, limits and other options**. Hearth then pushes the branch and opens the pull request, with the result as its description. If the work wasn't approved, it's a draft.

This needs GitHub's command line tool, [`gh`](https://cli.github.com), signed in. The agents themselves still aren't allowed to push.

## Models

Each agent has its own model. On Copilot CLI, Hearth offers the models on this computer that Copilot CLI is set up to use, for example from LM Studio. Steps run one at a time, so if the developer and the tester use the same model, only one has to be loaded. The lead can stay on a stronger model.

## The project's own setup

Agents also follow the setup in the project they work on:

- **Instructions, skills and agents** are used straight away, for example `AGENTS.md`, `CLAUDE.md`, and the skills and agents in `.github` or `.claude`. With Copilot CLI, your personal Copilot instructions and skills apply too.
- **Tool servers and hooks** can start programs on your computer, so they stay off until you allow them. Hearth shows you the commands first, and asks again if they change.

You can switch this off for any automation.

## Your own loop

In the editor, choose **Add a repeat**, then choose the agents that build, test and review.
