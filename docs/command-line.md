# Command line

```sh
npx agent-hearth                      # open the app
npx agent-hearth list                 # your automations
npx agent-hearth run <automation>     # run one now and wait
npx agent-hearth run build-features --folder ~/projects/shop --requirements @features.md
npx agent-hearth cancel <run>
npx agent-hearth status               # what is running, and whether schedules are in place
```

Add an automation in the app first, then use its name from `list`.

`--requirements` takes text, or `@` and a file name. `--port 4180` uses another port, and `--no-open` starts Hearth without opening a browser.

From a copy of the repository, use `node bin/hearth.js` in place of `npx agent-hearth`.

## Where things are kept

Agents, skills, scripts and automations are plain files in your workspace folder. **Settings** shows where it is. Everything else is in `~/Library/Application Support/Hearth` on a Mac, or `%LOCALAPPDATA%\Hearth` on Windows. Copies of projects made on a Mac are in `~/Library/Hearth`.

## Remove Hearth

1. Switch off or delete your automations, so that nothing stays scheduled.
2. Delete your connections, to clear their saved passwords.
3. Delete the folders above.
