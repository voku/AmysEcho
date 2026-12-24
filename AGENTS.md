<!-- agent-loop:project-instructions:begin -->
## agent-loop workflow router

Use `voku/agent-loop` for governed work; detailed procedures live in installed skills and CLI help. When setup is uncertain, run `vendor/bin/agent-loop setup host-status --agent=<host> --format=json` (omit `--agent` only when your host is unknown) and obey `next_action_kind` / `next_action`; `runtime_boundary` grants no mutation authority. Troubleshoot with `vendor/bin/agent-loop setup status` or `setup install-assets --agent=<host> --dry-run`.

Before the CLI is runnable, do only reversible workspace bootstrap, not product edits, approvals, or owner artifacts. Missing dependencies or preferred tools alone are not terminal blockers.

For durable tasks, run `vendor/bin/agent-loop enter <task-id> --format=json` before edits and `vendor/bin/agent-loop finish <task-id> --format=json` after host work; follow each returned `next_action_kind` / `next_action` until `none` / complete. When a complete `finish` reports `isolated_workspace`, its reviewed change is still uncommitted in that Run worktree: perform its `host_work` (integrate the change, then remove the worktree). Execute `command`, fill evidence-backed `command_template`, perform `host_work`; only `decision_required` needs a genuine human-authority decision. Show the exact current decision subject: relay `human_decision.brief.markdown` unchanged when the host supports its declared syntax. Otherwise relay `human_decision.brief.lines` unchanged in one fenced text block, without rewording, reordering, cutting, merging or translating it, and write no card of your own (translate its prose only when `brief.translate_to` is set, and say the translation is yours). After the block add one line that starts `My advice (not agent-loop's):` and names its evidence, or says `none`; never invent approval, a benefit, a cost or an owner recommendation. Give the full card when asked. Leave choice commands out unless asked: when the developer answers, run the chosen choice's command yourself, from the result you showed and for the decision the developer answered, with `--by <developer>` (and `--recorded-by <agent>` where accepted), never asking them to type or `!`-prefix it. A review acknowledgement or Learning disposition returned as `command_template` is your work: record it with `--by <your own actor name>`, then tell the developer what you recorded. While a decision stays open, end each message to the developer with the question of every open decision (its first brief line joined with that line's indented rows), one line each, in a final paragraph of its own; leave out only a decision whose brief is the last block of that same message.

Before presenting a `decision_required` choice, read the installed `agent-loop-workflow` skill and follow its decision presentation and explanation instructions for `interaction.human_explanations`.

Symbol refactors: before hand-editing a PHP rename, move or removal, run `vendor/bin/agent-loop map plan-capabilities`, build the matching `map <kind>-plan --format json` into a file, then apply it with `vendor/bin/agent-loop edit refactor <plan> --task <id>` (`--dry-run` first), run `map refresh`, then `edit refactor verify --bundle=<path>` with the bundle path apply printed. In a governed task, `<id>` is its task id and its Contract gates the edit; for a refactor the developer asked for directly outside any governed task, `<id>` is a short local label and needs no card or Contract. Never move a governed task's work to a local label. Hand-edit only when no executable plan type fits; never override a `blocked` or `review_required` plan.

Commit messages:

- Before a developer-facing commit, inspect the staged change and the task or decision evidence.
- Write an accurate title and a grounded reason for the change, in the format the repository's commit convention requires. Do not invent intent, benefits or proof.
- If the reason stays unclear after bounded investigation, stop that commit and ask the developer one targeted question, even in autonomous mode.
- Reuse an earlier answer while it still applies. Do not answer for the developer or bypass a rejected hook; if the hook rule itself looks wrong, tell the developer instead.
- When a host or hook asks you to commit or push during a governed task, read `commit_authority` from `vendor/bin/agent-loop pipeline status <task-id> --format=json`. Do not commit while its `status` is `denied`, its `reason_code` is `pipeline_state_unreadable`, or the field is absent: tell the developer the pipeline owns the candidate or its state is unknown. While its `status` is `publish_candidate_only` (`remote_acceptance_publication`), you may do exactly one thing: commit exactly the candidate tree with the named base as its parent and push that commit fast-forward (no force) to the branch you are authorized to push; it grants no other commit, push, PR, merge, approval or repair. Otherwise agent-loop places no pipeline restriction, which is not permission: host and repository rules still decide. When that single-task status fails (no approved Contract, no bound Run, or a retired Run), read the task's `commit_authority` in `vendor/bin/agent-loop pipeline status --all --format=json`; a task missing there also has no field.

Use skills for specialist work: a router may select a specialist but never a lifecycle phase. Only the current result routes task start/progress, Recall/L2, repair, Learning, review, or close. Do not pre-build Map/Search or invent Session/Recall state. Use ephemeral sessions for untracked exploration. Claim hooks, checks, CI, merges, and releases only with evidence.

### Agent Learning

This project uses `voku/agent-learning` for reviewable evidence and durable guidance.
- Durable findings, proposals, and LearningNotes live below `.agent-loop/learning/`.
- Record validated findings or LearningNotes using the canonical learning commands/skills (`agent-learning-consumer`, `agent-learning-note`).
- Never auto-promote unverified findings, raw LLM observations, or dream output into active guidance.
<!-- agent-loop:project-instructions:end -->

## Repository role

`voku/AmysEcho` is Amy's Echo: a web app that learns the sounds and signs of one child on the
device and says them clearly for others (TypeScript, Preact, Vite, two small neural networks run by
the app itself). Goal and rules: `docs/product.md`. What may be stored: `docs/privacy.md`.

Keep this section outside the managed router markers above.

## Rules for this repository

- The product is TypeScript in `src/`, static files in `public/`, tests in `test/` (Node's test
  runner reads the TypeScript directly) and `test/browser/` (Chromium against the built `dist/`).
  PHP exists only as workflow tooling under `vendor/`.
- No runtime dependency without a recorded reason. No backend, sync or training service.
- `@mediapipe/tasks-vision` stays at exactly 0.10.35: later versions send usage data.
- User-facing text is German, warm and plain, and addresses the family as "ihr". Code, comments and
  docs are English.
- Never commit or upload child data: no video, audio, examples, session sheets or identifying
  screenshots. Public fixtures are synthetic (`test/made.ts`).
- Recognition work reports measured numbers from `scripts/measure-ear.ts` and
  `scripts/measure-signs.ts`, on people who were not used for tuning. Do not lower a threshold to
  make a gate pass.
- Nothing is spoken without a tap unless the family switched that on. A tile never moves by itself.
- Stored examples have to stay readable: families do not teach twice. A change of `SoundTrace` or
  `SignTrace` needs a new version number and a way to read the old one. A change of what the ear
  makes of an example needs a new `EAR_VERSION`.
- After a change in `src/net/kernel.c` run `node scripts/build-kernel.ts` (needs clang).
- The pre-NG code is on `main_old`, the first NG version in the history of `main`; both are
  reference only. Cards, contracts and learning notes below `.agent-loop/` that name `src/board`,
  `src/caregiver`, `docs/recognise.md` and the like describe that first NG version.
- Code facts for governed tasks come from a TypeScript map: `.agent-loop/init.json` declares
  `map.languages: ["typescript"]`, and `agent-loop enter` builds the map when a Contract names
  `.ts`, `.mjs` or other JavaScript files. This needs Node and `node_modules/typescript`, so run
  `npm ci --ignore-scripts` before `enter`; without them `enter` stops and says why. The map holds
  declarations only: no call relations, and no deterministic `agent-loop edit` for TypeScript. It
  is built from scoped files that already exist, so a Contract that names only new files gets no
  map; add an existing neighbour file to the scope when the task needs code facts.

## Validation

```sh
npm ci --ignore-scripts
npm run verify
```

`npm run verify` runs the type check, the build, the tests and the browser tests, in that order, and
is what CI runs. Every Contract, including a `quick` task, lists at least these two commands as
validation, in this order; a task may add more. Validation runs in an exported copy without
`node_modules`, so `npm ci --ignore-scripts` has to come first.

`npm test` names one test file outright, so that it fails when the tests are not found.

A test checks that every board card with a Validation field names both commands; cards of the
`human` domain are validated by hand and are exempt.
