# Launch kit

Words and pictures for telling people about Hearth. Everything here is true of version 1.2.0. If you change a claim, check it against "What has been tested" in the main README first.

## Links

- Website: https://kapoor-labs.github.io/agent-hearth/
- The loop, in the demo: https://kapoor-labs.github.io/agent-hearth/demo/?to=/runs/demo-loop
- Tutorials: https://kapoor-labs.github.io/agent-hearth/tutorial/
- Code: https://github.com/kapoor-labs/agent-hearth
- Work Hearth did on itself: https://github.com/kapoor-labs/agent-hearth/pull/1

## The message

Use the same words everywhere, in this order.

- **Headline:** Put your coding agents to work. Know if it was worth it.
- **One line:** Hearth runs Copilot CLI and Claude Code in loops and on schedules, on your own computer, and shows what each run got you.
- **Three points:**
  1. **It repeats until it passes.** A lead plans, a developer builds, a tester checks, and the lead approves the work or sends it back.
  2. **You see if it was worth it.** Every run shows what it found and what it cost.
  3. **Use the CLI you have.** Choose Copilot CLI or Claude Code for each step. Copilot CLI steps can also use a model on your own computer.

Don't say:

- "Any agent". It's Copilot CLI and Claude Code.
- That the work always passes. A loop stops after 15 rounds at most, and says so if it wasn't approved.
- That agents can't push or can't harm anything. They aren't allowed to push, and they work in a separate copy, but it isn't a locked box.
- That Claude Code has been tested for real. So far that's only a stand-in.

## Pictures

All in [`docs/media`](../docs/media).

| File | Use it for |
|---|---|
| `hearth.gif` | README, Reddit, dev.to |
| `hearth.mp4` | X, LinkedIn, Product Hunt |
| `social.png` | Link previews (1280 × 640) |
| `loop.png`, `history.png`, `steps.png` | Galleries, one for each of the three points (1200 × 750) |

## Posts

- [Show HN](show-hn.md)
- [Reddit](reddit.md)
- [LinkedIn and X](social.md)
- [Product Hunt](product-hunt.md)
- [Article for dev.to or your blog](article.md)

They are drafts, written in the first person for you to change. Check that the story matches what happened to you. Hacker News asks people not to post generated text, so rewrite that one in your own words.

## Launch checklist

Before:

- [ ] In the repository's **Settings**, under **Social preview**, upload `docs/media/social.png`
- [ ] Run `npx agent-hearth` on a computer that has never had it
- [ ] Follow "Improve a project" from start to finish, as a stranger would
- [ ] Try one loop with the real Claude Code, and update "What has been tested"

On the day:

- [ ] Post to Hacker News first, on a day when you can answer comments for several hours
- [ ] Post to one subreddit at a time, after reading its rules on self-promotion
- [ ] Post on LinkedIn and X with the video attached, and put the link in the post

After:

- [ ] Answer every issue in the first week, even if only to say you've seen it
- [ ] Publish the article a few days later, using the questions people asked
- [ ] Ask people who ran a loop for a link to the pull request it made
