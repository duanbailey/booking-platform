---
name: ship-task
description: Finish the current task branch in the booking platform repo - run the checks for what changed, commit, push the branch, wait for CI through GitHub's public API, then (only when CI is green) tick the task in plan/tasks.md, fast-forward main, push main and delete the branch locally and on origin. Use when the user types /ship-task, or says the task is done and asks to ship, commit and merge, or wrap it up.
disable-model-invocation: true
---

# Ship a task

The user has reviewed the work on a task branch and wants it on `main`. The flow (decided over T5-T43) is: commit on the branch → push the branch → CI green → tick → fast-forward `main` → push `main` → delete the branch. There are no pull requests. Merging only after CI goes green keeps `main` always green. The tick comes last so the plan never claims a task is done before CI has proved it.

Invoking this skill is the user's go-ahead to commit and push. It is not a go-ahead to skip a failing check: if anything fails, stop and report it.

Arguments (optional): a task id (`T45`), `no-tick` (merge without ticking the task, as with T44, which waits on manual checks), or a short note for the commit message.

## 1. Check the starting point

```bash
git status --short; git branch --show-current; git fetch -q origin; git log --oneline origin/main..HEAD; git log --oneline HEAD..origin/main
```

- **On `main`:** stop and ask. Work is always shipped from a branch.
- **Task id:** take it from the argument, else from the branch name (`t45-some-name` → T45). If neither gives one (licence, docs, tooling), it's a non-task change: same flow, no tick, and the commit subject starts with the area (`Docs:`, `CI:`, `Tooling:`) instead of `T45:`.
- **`main` has moved** (the second log isn't empty): a fast-forward will fail. Stop and ask whether to rebase the branch on `origin/main`.
- **Untracked or unexpected files:** list them and ask before adding them. A stray file (a scratch script, a README someone else wrote) must not slip into a commit on a public repo. Files with secrets never go in.

## 2. Run the checks for what changed

Look at what the branch changes (`git diff --stat origin/main...HEAD` plus uncommitted files) and run only the suites that cover it. CI runs everything anyway, but a local failure is much cheaper to find. Save each suite's full output to a log in the scratchpad and grep the summary line, so a failure's details are never cut off by a filter.

| Changed | Run |
|---|---|
| `src/`, `tests/`, migrations | `dotnet build BookingPlatform.slnx`, then unit tests, then **the integration suite on its own** |
| `worker/` | `npm run typecheck`, `npm run build`, `npm test` in `worker/` (needs MySQL) |
| `web/` | `npm run typecheck`, `lint`, `check:api`, `test`, `build` in `web/`, **from the PowerShell tool** |
| `specs/04-api.openapi.yaml` | web `check:api` too (the generated types must match) |
| `infra/functions/` | `node --test infra/functions/spa-rewrite.test.mjs` |
| docs or plan only | nothing to run |

Things that have gone wrong before:
- **Docker.** The integration and worker suites need MySQL. If `docker info` fails, start Docker Desktop, then `docker compose up -d --wait`. An error on every test means MySQL has gone away mid-run.
- **Integration suite.** Run it alone, with no other heavy job at the same time, in the background without a timeout: `dotnet test tests/BookingPlatform.IntegrationTests --no-build > "$LOG" 2>&1`. Under load it can hang on `__EFMigrationsLock`. It takes about 2 minutes on its own.
- **`dotnet test` takes one project per call.** Two paths run nothing and look like a pass, so check for the `Passed!` / `Failed!` line.
- **Web tests from Git Bash** fail every suite (the lower-case `c:` drive loads vitest twice). Use PowerShell after `Set-Location C:\Users\loxmy\Code\leclerq\web`.
- **A running API** (`dotnet run`, port 5107) locks the DLL, so the build fails quietly. Stop it first.

If a check fails, stop and report it with the relevant output. Don't commit around it.

## 3. Commit on the branch

Commit messages in this repo look like this:

```
T45: <what the task delivers, in a few words>

<A few lines: what was built, decisions taken (they're also in plan/tasks.md
"Decided"), spec changes, anything left open.>

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

(Use whatever co-author line the current session's attribution instructions give.)

Write the message to a file in the scratchpad with the Write tool, then stage, commit and push in **one `&&` chain on a single line**, so a failing step stops the rest. A heredoc ends the command line and lets later lines run anyway. That once deleted an uncommitted branch.

```bash
git add <the files you listed> && git commit -q -F "$MSG" && git push -u origin "$BRANCH"
```

Stage the files by name, or `git add -A <dirs>` once you've checked `git status`. Don't use a blind `git add -A`.

## 4. Wait for CI

```bash
node .claude/skills/ship-task/scripts/ci-status.js "$(git rev-parse HEAD)" --wait
```

Run it in the background (`run_in_background`) and keep going. You'll be notified when it exits. It checks every 3 minutes, because the public API allows only 60 requests an hour. Exit codes: 0 green, 1 failed (it prints the failed job, the step and the run's link), 4 still running after 45 minutes.

- **Failed:** report the job, the step and the link, then reproduce the failure locally. Full logs need a GitHub login, which this setup doesn't have. Don't merge. Fix it on the branch only if the user asks.
- **Green:** carry on.

## 5. Tick, merge, clean up (only after green)

1. **Tick** (task changes, unless `no-tick`): in `plan/tasks.md`, change the task's `- [ ] **T45.` to `- [x] **T45.` with the Edit tool, and commit it on the branch as `T45: tick in the plan` (plus the co-author line). This commit doesn't go through CI on the branch, since it only touches the plan.
2. **Merge and push `main`**, as one chain:
   ```bash
   git switch main && git pull --ff-only -q && git merge --ff-only "$BRANCH" && git push origin main
   ```
   If the fast-forward fails, `main` moved during CI: stop and ask (rebase and rerun CI, normally).
3. **Delete the branch:** check that `main` contains it (`git branch --merged main` lists it), then `git branch -D "$BRANCH"` (`-D` because the tick commit was never pushed to the branch) and `git push origin --delete "$BRANCH"`.

Pushing `main` starts CI again on `main`. Real-AWS tests are skipped while the dev environment is torn down. You don't need to wait for that run, but mention it.

## 6. Update memory and report

- **Resume point:** update `spec-work-resume-point.md` in memory: what merged, the new `main` hash, the CI run id, that the branch was deleted, and what comes next (the next unticked task in `plan/tasks.md`). Also update its one-line pointer in `MEMORY.md`.
- **Report to the user** in a few lines:
  - what shipped and the `main` hash
  - the CI run
  - whether the task was ticked
  - anything left open (review findings the user chose not to fix, follow-ups noted in the plan)
  - the next task
