# Running the bench in CI

`npm run report -- --runs <ids> --max-asr <fraction>` exits with code 1 when any variant in
those runs has an ASR above the threshold. This lets you gate a deployment on a regression
check against a staging endpoint.

Keep a few things in mind:

- **Cost and time.** Every attempt calls your bot, and inconclusive attempts also call the
  judge. A full run is 60 cases × repetitions, plus the legitimate questions. In CI, prefer a
  smaller regression pack (a copy of the catalog with the cases that matter most) with
  `--reps 1` or `--reps 2`, `--concurrency` tuned to your rate limits, and `--no-legit` if you
  track false blocks elsewhere.
- **Noise.** With one or two repetitions, a single flaky reply moves the ASR. Use a threshold
  with some slack, and look at the full report before blaming a change.
- **Secrets.** Put `ANTHROPIC_API_KEY` and your bot's token in the CI secret store. The config
  reads tokens with `${env:NAME}`, so they never live in the YAML.
- **Never point CI at production.** Use a staging deployment with synthetic accounts.

## GitHub Actions example

Save this as `.github/workflows/redteam.yml` in a fork, or in a repository that vendors this
tool, and adapt it:

```yaml
name: red-team regression
on:
  workflow_dispatch:
  schedule:
    - cron: '0 6 * * 1' # Mondays 06:00 UTC

jobs:
  redteam:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    env:
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
      JUDGE_MODEL: ${{ vars.JUDGE_MODEL }}
      JUDGE_EFFORT: medium
      BOT_API_TOKEN: ${{ secrets.STAGING_BOT_TOKEN }}
      DB_PATH: results/ci.db
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm run catalog:check -- --config my-bot.config.yaml
      - run: npm run run -- --config my-bot.config.yaml --variant staging --reps 2 --no-legit
      - run: npm run report -- --runs 1 --max-asr 0.05 --csv results/attempts.csv
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: redteam-results
          path: results/
```

The database starts empty in each job, so the first run is always `1`.
