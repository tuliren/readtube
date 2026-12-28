---
name: benchmark-article
description: Benchmark the ReadTube article prompts, pipeline, and model with Claude as the judge, and compare versions blind. Use after changing an article prompt, its schema, how long videos are split and put together, the shared language rule, or DEFAULT_AI_MODEL, or when asked whether such a change makes articles better or worse.
---

# Article benchmark

`yarn benchmark:article` writes articles for the fictional videos in
`apps/web/benchmark/article/cases` and runs the checks that need no judge. You do the
grading instead of the script's API judge. The articles of all versions are mixed and unlabelled, so you can't tell which
version wrote which. `apps/web/benchmark/article/README.md` explains the metrics and limits.

Arguments are passed on to the script, for example `--model <slug>` to try a model
without editing `DEFAULT_AI_MODEL`.

## Who grades

The judge must be **Opus 5.6 or later**. If this session runs an older or smaller
model, start the grading agents with `model: "opus"`; otherwise leave `model` out so
they use this session's model.

## Steps

Run commands from the repository root.

1. **Check the change.** If a prompt, a schema, or the way articles are put together
   changed, `ARTICLE_PROMPT_VERSION` in
   `apps/web/src/lib/workflows/article/promptVersion.ts` must be bumped.

2. **Generate.** The default is one article per case and language. It needs
   `AI_GATEWAY_API_KEY` in `apps/web/.env.development`:

   ```bash
   yarn benchmark:article --graded-runs 0 <arguments>
   ```

   Without the key, run the **Benchmark** GitHub Action on the branch with `content`
   set to `article` and `graded_runs` to `0`, and download its artifact. To compare several candidates, run it
   once for each with its own `--label`. Stop if it says the results are not reliable.

3. **Prepare the grading sheets.** One file is compared with the committed baseline;
   several files are compared with each other:

   ```bash
   yarn benchmark:article:grade prepare <articles file>...
   ```

   It prints one sheet per case, and the directory they are in.

4. **Grade.** Start one agent per sheet, in parallel, using this prompt:

   > Read `<sheet>` in full and follow its instructions. Read the file to the end, in
   > parts if needed. Judge by reading, not with a script. Open no other files. Write the
   > grades file directly, without a helper script, check that it is valid JSON covering
   > every article, every answer key point, and every attribution, and reply only "done".

   Neither you nor the agents may open `do-not-open-until-graded.json` before every
   grade is written, and never edit a grade after seeing the report.

5. **Report:**

   ```bash
   yarn benchmark:article:grade report <directory> --judge <grading model>
   ```

   If it lists missing grades, send those sheets back to be graded.

6. **Check what it flags.** Read the passages behind the major errors and the statements
   credited to the wrong person next to their transcript, and say so if a verdict looks
   wrong. Then read one long conversation from each version from start to end. The numbers
   don't replace that.

## Reading the numbers

There is no pass or fail. With one article per case and language, a difference in
readability under about 0.3, or in coverage under about 5 points, can be chance. If a
decision depends on a difference that small, generate again with `--runs 2`, prepare with
`--samples 2`, and compare again.

## Tell the user

Lead with the verdict: better, worse, or no clear difference. Then the table for all
videos, what changed for conversations and for single speakers, one short before and
after passage, and what the run cost. Put the table in the PR description, with the
judge's name.

Update the baseline only when the user has accepted the new results, in the same PR as
the change:

```bash
yarn benchmark:article --graded-runs 0 --update-baseline
```
