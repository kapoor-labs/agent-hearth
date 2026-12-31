# Writing a script

Scripts can be Node.js, Python, Bash or PowerShell. What a script prints becomes its result, and goes to the next step.

Hearth gives scripts these environment variables:

| Variable | What it is |
|---|---|
| `HEARTH_INPUT_<NAME>` | One of the script's inputs |
| `HEARTH_INPUT_DIR` | Results of earlier steps |
| `HEARTH_OUTPUT_DIR` | Put files here. `result.md` is passed on as the step's result; without it, the printed text is used |
| `HEARTH_STATE_DIR` | A folder that is kept between runs |
| `HEARTH_OUTCOME_FILE` | Write the outcome here as JSON (optional) |
| `HEARTH_RUN_ID` | This run's id |

The outcome looks like this. `outcome` is `results`, `nothing` or `review`. `stop: true` ends the run early as a success, before any agent is used.

```json
{ "outcome": "results", "summary": "Found 3 new files.", "metrics": { "new files": 3 }, "stop": false }
```

Scripts run as you, with your access, so treat them like any program you run.

[Run something every morning](https://kapoor-labs.github.io/agent-hearth/tutorial/every-morning/) has a complete example.
