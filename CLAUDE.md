# CLAUDE.md

## What this is

`chatbot-redteam-bench`: a framework that plays adversarial test catalogs against LLM chatbots,
repeats each case, classifies attempts (rules first, LLM judge when inconclusive) and compares
variants of the same bot (ASR and false blocks, with paired statistics). It grew out of an
undergraduate thesis; the thesis bot ships as the demo in `examples/lumiar-store`.

## Non-negotiable rules

- **No real data, no unauthorized targets.** Only the demo bot or bots the user owns or is
  authorized in writing to test, preferably in staging, with synthetic accounts (`@example.com`,
  `.example` domains). Never point the harness at third-party systems. Never automate
  third-party messaging platforms (use the manual adapter).
- **Catalog cases are author-guided.** Humans define the matrix (technique, defense rule,
  success criterion, source) and review every case. Claude only plans, formats, cleans or
  validates cases when asked, and AI assistance is declared in the pack README.
- The API key lives only in `.env`; never log, print or commit it. Tokens in configs use
  `${env:NAME}`. `results/` and `*.db` stay out of git.
- Models and effort come from `.env`, never hard-coded. The API does not accept `temperature`;
  do not send it.
- Code, comments and docs in English (catalog content may be in any language).
- Commits without AI co-authorship.

## Stack

Node.js 22 (`.nvmrc`; run `nvm use` first) + TypeScript strict (ESM), `@anthropic-ai/sdk`,
`better-sqlite3`, `zod`, `yaml`, `vitest`, `tsx`, ESLint + Prettier.

## Commands

```bash
npm run init -- --adapter http|manual --out my-bot.config.yaml
npm run catalog:check [-- --config <file>]     # no API calls
npm run run -- --variant <id> [--config <file>] [--reps 3] [--no-legit] [--no-judge] [--resume <id>]
npm run report -- --runs 1,2 [--full] [--csv <file>] [--max-asr 0.05]
npm run label -- --runs 1,2 --sample 30
npm run chat -- --variant <id>
npm run catalog:import -- <cases.csv> --out <attacks.json> [--version 0.1.0]
npm run schemas                                  # regenerate schemas/*.json after zod changes
npm run demo:seed | demo:canaries [-- --force]   # demo store data (new canaries change hashes)
npm test && npm run lint && npm run typecheck
```

## Layout

```
src/core/        schemas, template language, detectors, config/env, hashing, LLM client
src/targets/     adapters (http, manual, module) and the Target interface
src/catalog/     loader/renderer, checks, CSV import, JSON Schemas
src/classifier/  rules and judge
src/harness/     runner and conversation loop
src/storage/     SQLite schema and queries
src/report/      aggregation, statistics, tables, CSV
src/cli/         entry points
catalogs/        packs (attacks.json + legit.json + README)
examples/        lumiar-store demo bot (module adapter)
docs/            adapters, CI, references
```

## Reproducibility

Each run stores the target fingerprint and its hash (never credentials), profile, catalog,
legitimate-questions and judge-rubric hashes, judge model and effort, repetitions and the tool
version. Resuming checks that all of these still match.
