---
name: benchmark-summary
description: Benchmark the ReadTube summary prompt and model with Claude as the judge, and compare the result with the committed baseline. Use after changing the summary prompt, its schema, the shared language rule, or DEFAULT_AI_MODEL, or when asked whether a prompt or model change makes summaries better or worse.
---

# Summary benchmark

`yarn benchmark:summary` generates summaries of the fictional transcripts in
`apps/web/benchmark/summary/cases`. You do the grading instead of the script's API
judge. The baseline's summaries are mixed in with the new ones, unlabelled, so both
sides get the same judge and you can't tell which is which.
`apps/web/benchmark/summary/README.md` explains the metrics and limits.

Arguments are passed on to the script, for example `--model <slug>` to try a model
without editing `DEFAULT_AI_MODEL`, or `--languages zh-Hans,ja`.

## Who grades

The judge must be **Opus 5.6 or later**. If this session runs an older or smaller
model, start the grading agents with `model: "opus"`; otherwise leave `model` out so
they use this session's model.

## Steps

Run commands from the repository root.

1. **Check the change.** If the prompt or schema changed, `SUMMARY_PROMPT_VERSION` in
   `apps/web/src/lib/workflows/summary/promptSections.ts` must be bumped.

2. **Generate**, without the API judge. The default is 240 summaries, takes a few
   minutes, and costs about $0.30:

   ```bash
   yarn benchmark:summary --graded-runs 0 <arguments>
   ```

   It prints the path of the summaries file. An exit code of 1 with a "Significant
   regression" report means too many thin summaries; carry on and grade anyway. Stop if
   it says the results are not reliable.

3. **Prepare the grading sheets:**

   ```bash
   yarn benchmark:summary:grade prepare <summaries file>
   ```

   It prints one sheet per case, and the directory they are in.

4. **Grade.** Start agents in parallel with two sheets each (six agents for the full
   set), using this prompt:

   > Read `<sheet 1>` in full and follow its instructions, then do the same for
   > `<sheet 2>`. Read each file to the end, in parts if needed. Judge by reading, not
   > with a script. Open no other files. Write each grades file
   > directly, without a helper script, check that it is valid JSON covering every
   > summary and every answer key point, and reply only "done".

   Neither you nor the agents may open `do-not-open-until-graded.json` before every
   grade is written, and never edit a grade after seeing the report.

5. **Report:**

   ```bash
   yarn benchmark:summary:grade report <directory> --judge <grading model>
   ```

   If it lists missing grades, send those sheets back to be graded.

6. **Check what it flags.** The report names the summaries by case and language. Read
   the ones behind each regression and each major error next to their transcript, and
   say so if a verdict looks wrong.
   Passing is not the same as no change. Coverage in one language moves by up to about 3
   points by chance, and a run only fails at 5. If it dropped by 3 to 7 points, repeat
   steps 2 to 5 once and average the two reports before calling it either way. If thin
   summaries are close to their limit, repeat step 2 with `--runs 30`; that needs no
   grading.

## Tell the user

Lead with the verdict: better, worse, or no clear difference. Then the per-language
table, what changed in the summaries themselves with an example, and what the run cost.
Put the table in the PR description, with the judge's name.

Update the baseline only when the user has accepted the new results:

```bash
yarn benchmark:summary --update-baseline --runs 30 --graded-runs 6
```

This uses the API judge, so the GitHub Action keeps a baseline it can compare with. It
also replaces the summaries this skill grades against. Commit both baseline files in the
same PR as the change.
