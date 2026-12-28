# Summary benchmark

Measures the summary prompt and model on a fixed set of transcripts, and compares the result with the committed baseline. Run it for any change to the summary prompt, its output schema, the shared language rule, or `DEFAULT_AI_MODEL`.

It exists because some failures are random. A prompt can produce a good summary nine times and stop after the first key point on the tenth, so reading a few outputs doesn't show whether a change made things better or worse.

## Running it

There are two ways to run it. They generate summaries the same way and differ in who grades them.

|                                               | Judge                                     | Compared with                                              |
| --------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------- |
| `/benchmark-summary` in Claude Code           | Claude in your session, Opus 5.6 or later | The baseline's summaries, graded again in the same session |
| `yarn benchmark:summary` or the GitHub Action | `JUDGE_MODEL` through the AI Gateway      | The scores in `baseline.json`                              |

Prefer the skill when you change a prompt or model. The script needs no one at the keyboard, and its judge is pinned so that its scores stay comparable over time.

### With Claude as the judge

Run `/benchmark-summary`, with any of the script's options after it. The model behind a session changes over time, so its scores can't be held against stored ones. Instead, `prepare` shuffles the new summaries together with those in `baseline-summaries.json` and hides which is which, and Claude grades them all. Thin summaries are still compared with `baseline.json`, since they are counted rather than judged.

### With the script

Locally, with `AI_GATEWAY_API_KEY` in `apps/web/.env.development`:

```bash
yarn benchmark:summary
```

Options:

- `--model <slug>`: try another AI Gateway model without editing `DEFAULT_AI_MODEL`.
- `--languages <codes>`: target languages. Default `zh-Hans,en`.
- `--runs <n>` and `--graded-runs <n>`: summaries per case and language, and how many of them to grade. Defaults 10 and 2.
- `--cases <ids>`: run only some cases, for quick iteration. Skips the baseline comparison.
- `--update-baseline`: save the result as the new baseline.

The markdown report and every generated summary are written to `scripts/output/`, which git ignores.

On GitHub, run the **Benchmark** action on your branch. It runs the article benchmark in parallel, unless `content` is set to `summary`. The report appears in the job summary, and the generated summaries are attached as the `benchmark-summary` artifact. The action needs the `AI_GATEWAY_API_KEY` repository secret.

## What it measures

| Metric                   | Meaning                                                                                               | Regression when it worsens by more than |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Thin summaries           | Full summary under twice the length of the short one, which means the model stopped early             | 5 percentage points                     |
| Core points covered      | Share of the answer key's core points the full summary conveys, graded by a model from another vendor | 5 percentage points                     |
| Major errors per summary | Claims that would leave a reader with a wrong belief about the video, found by the same grader        | 0.25                                    |

The app retries a thin summary once, and the benchmark doesn't, so the thin rate shows how often the prompt itself fails.

Thin summaries are not graded, so coverage and errors describe the summaries that came out complete. Otherwise one random early stop would swing the average.

Length, time, cost, and coverage of all points are reported but don't fail the run. The run exits with an error on a regression, or when more than 5% of calls fail. The limits are in `src/lib/benchmark/summary/compare.ts`.

Grading is done by a model, so compare versions with each other rather than reading the percentages as absolute scores.

## Updating the baseline

When a prompt or model change is intentional and the results are acceptable, run `yarn benchmark:summary --update-baseline --runs 30 --graded-runs 6` and commit `baseline.json` and `baseline-summaries.json` in the same PR. The larger run keeps chance out of the numbers that later runs are held to. A change to the cases or to the grading model also needs a new baseline, because results from different cases or graders can't be compared. A unit test fails until it is updated.

## Cases

Each file in `cases/` is a transcript with an answer key. **Every case is fictional**: the people, companies, products, and numbers are invented. This repository and its Action logs are public, so never add a real video's transcript, title, or ID.

The set covers different shapes of video (lessons, story, interview, review, tips, argument, opinion, news, and a one-minute clip) in English and Chinese. `core: true` marks a point that a reader must get to know what the video says.
