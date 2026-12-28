# Article benchmark

Measures the articles that the app writes from transcripts, on a fixed set of videos. Run it for any change to the article prompts, their output schemas, how long videos are split and put together, the shared language rule, or `DEFAULT_AI_MODEL`.

Articles fail in ways summaries don't. A long video is written in parts by separate model calls, a conversation has to say who is talking, and the text must hold up when read from start to end. So besides coverage and errors, this benchmark looks at attribution, seams between parts, and readability.

## Running it

There are two ways to run it. They generate the articles the same way and differ in who grades them. Both grade the new articles together with those in `baseline-articles.json`, without telling the judge which is which.

|                                               | Judge                                     |
| --------------------------------------------- | ----------------------------------------- |
| `/benchmark-article` in Claude Code           | Claude in your session, Opus 5.6 or later |
| `yarn benchmark:article` or the GitHub Action | `JUDGE_MODEL` through the AI Gateway      |

Prefer the skill when you change a prompt or model. The script needs no one at the keyboard. It has no pass or fail either: read the report, since small differences can be chance.

For the script, put `AI_GATEWAY_API_KEY` in `apps/web/.env.development`:

```bash
yarn benchmark:article
```

Options:

- `--model <slug>`: try another AI Gateway model without editing `DEFAULT_AI_MODEL`.
- `--label <name>`: name of this version in reports. Default: the prompt version.
- `--cases <ids>`: run only some cases.
- `--runs <n>`: articles per case and language. Default 1.
- `--graded-runs <n>`: how many of those to grade. Default 1. Use 0 to only generate them and run the checks that need no judge, as the skill does.
- `--update-baseline`: save the articles as the new baseline.

Everything is written to `scripts/output/`, which git ignores. On GitHub, run the **Benchmark** action on your branch. It runs the summary benchmark in parallel, unless `content` is set to `article`. The report appears in the job summary, and the articles are attached as the `benchmark-article` artifact.

## What it measures

Graded blind, on one article per case and language:

| Metric                                  | Meaning                                                                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Readability                             | 1 to 5, for reading the article from start to end                                                                                                            |
| Statements credited to the right person | Of the statements in the answer key that made it into the article, how many a reader would credit to the right person. Only for videos with several speakers |
| Core points covered                     | Share of the answer key's core points the article conveys                                                                                                    |
| Major errors                            | Claims that would leave a reader with a wrong belief about the video                                                                                         |
| Defects                                 | Places with an unclear speaker, a seam, repetition, a heading that doesn't fit, or leftover speech                                                           |

Checked by code, on every article:

| Metric                                  | Meaning                                                                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Paragraphs with an "I" that is nobody's | First person outside quotation marks and outside a labelled speaker's turn. High is fine only if the whole article is meant to be in the speaker's own voice |
| Length against the transcript           | Words in the article per word in the transcript. Not for translations                                                                                        |

Time, the time until the overview and the first text of the article can be read, and cost are reported too. Cost is worked out from token counts and list prices.

Grading is done by a model, and the model behind a session changes over time. Compare versions that were graded together, and never hold a score against one from an earlier report.

## Updating the baseline

When a change is intentional and the results are accepted, run `yarn benchmark:article --update-baseline` and commit `baseline-articles.json` in the same PR. A change to the cases needs a new baseline too. A unit test fails until it is updated.

## Cases

Each file in `cases/` is a video with an answer key. `summaryCase` reuses the transcript and key points of a case of the [summary benchmark](../summary/README.md), so a change there changes this benchmark too. **Every case is fictional.** This repository and its Action logs are public, so never add a real video's transcript, title, or ID.

- `durationMinutes` sets the time stamps of the captions.
- `targets` are the article's languages. `null` is the transcript's own.
- `attributions` are statements that a reader must be able to credit to the right person. For conversations only.

The set covers conversations (two people with and without speaker marks, a long interview, and a panel of four), and single speakers (a lecture, a story, an opinion, a review, and a tutorial), in English and Chinese.
