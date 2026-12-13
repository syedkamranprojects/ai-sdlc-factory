# sdlc-factory

An AI-native software development lifecycle as a Claude Code plugin. A Jira story goes in; an intent, spec, plan, tests, code, reviews, QA evidence and a pull request come out, with humans at the judgment calls.

It follows the six stages of [Anthropic's AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook): each stage commits a file the next one reads.

## Installation and setup for Claude

This is a plugin for **Claude Code** (terminal, or the Code tab of the Claude desktop app). It does not run in ordinary claude.ai chat, because it needs Git and Node on your machine.

### 1. Prerequisites

- [Claude Code](https://code.claude.com/docs/en/setup), signed in
- Node 18 or later, and Git 2.31 or later, both on your PATH

```powershell
claude --version
```

```powershell
node --version
```

```powershell
git --version
```

### 2. Install the plugin

```powershell
claude plugin marketplace add syedkamranprojects/ai-sdlc-factory
```

```powershell
claude plugin install sdlc-factory@sdlc-factory-marketplace
```

Or, inside a terminal `claude` session: `/plugin marketplace add syedkamranprojects/ai-sdlc-factory`, then `/plugin install sdlc-factory@sdlc-factory-marketplace`.

### 3. Check it

```powershell
claude plugin list
```

You should see `sdlc-factory@sdlc-factory-marketplace` as enabled. Start a new session so the commands and hooks load.

### 4. Connect your tools (MCP)

All are optional; see [MCP tools](#mcp-tools) for what you lose without each. Skip any you have already connected.

Jira (Atlassian), then run `/mcp` in a session to sign in:

```powershell
claude mcp add --scope user --transport http atlassian https://mcp.atlassian.com/v2/mcp
```

Selenium, using the community server [@angiejones/mcp-selenium](https://www.npmjs.com/package/@angiejones/mcp-selenium). On Windows:

```powershell
claude mcp add --scope user selenium -- cmd /c npx -y @angiejones/mcp-selenium
```

On macOS or Linux, leave out `cmd /c`.

Git host and database: add the MCP server your team uses, following its own instructions. Give the database server a **read-only account**. Without a Git host server the release step uses the `gh` CLI if present, otherwise it lists the commands for you to run.

```powershell
claude mcp list
```

### 5. Set up your project

Open Claude Code in your project's Git repository (it needs at least one commit), then run:

```
/sdlc-factory:init
```

Check `commands` and `baseBranch` in the new `sdlc.config.json`, especially `commands.test`. Commit the file.

### 6. Run your first story

Start small and low risk:

```
/sdlc-factory:run PROJ-123
```

Without Jira, pass a description instead: `/sdlc-factory:run add a health check endpoint`. When the run stops for you, read the file it names, then type the `approve` or `reject` command it shows.

### Update or remove

```powershell
claude plugin marketplace update sdlc-factory-marketplace
```

```powershell
claude plugin update sdlc-factory@sdlc-factory-marketplace
```

```powershell
claude plugin uninstall sdlc-factory@sdlc-factory-marketplace
```

```powershell
claude plugin marketplace remove sdlc-factory-marketplace
```

### Troubleshooting

| Problem | What to do |
|---|---|
| `/sdlc-factory:...` commands are missing | Run `claude plugin list`, then start a new session |
| Approve says the hook did not run | Type the full command including `sdlc-factory:`; check `node --version` works |
| The run stops with "No test command configured" | Set `commands.test` in `sdlc.config.json`, then `/sdlc-factory:retry <KEY>` |
| "Base branch not found" | Set `baseBranch` in `sdlc.config.json` |
| A run seems stuck | `/sdlc-factory:status`, then `/sdlc-factory:run <KEY>` to resume |

## Use

In any Git repository:

| Command | What it does |
|---|---|
| `/sdlc-factory:init` | Detects build and test commands, writes `sdlc.config.json`, checks MCP tools |
| `/sdlc-factory:run PROJ-123` | Runs a Jira key, a story file or a description; also resumes |
| `/sdlc-factory:approve PROJ-123 intent` | Approves the pending gate (`intent`, `spec`, `plan`, `release`, `deploy`) |
| `/sdlc-factory:reject PROJ-123 spec <reason>` | Sends it back with your reason |
| `/sdlc-factory:retry PROJ-123 <guidance>` | Resumes a run stopped at `needs-human`; put `design`, `planning` or `requirements` first to go back there |
| `/sdlc-factory:cancel PROJ-123` | Cancels, keeping the branch |
| `/sdlc-factory:status` | Runs, what waits on you, metrics, HTML dashboard |
| `/sdlc-factory:incident <text or key>` | Turns a production problem into a new story |

Check `commands` after `init`: with no `test` command the run stops at verification. Commit `sdlc.config.json` so the team shares it, and review it in any repository you did not write, because the engine runs its commands on your machine.

## Pipeline

| Playbook stage | Factory step | Agent (default model) | Output | Gate |
|---|---|---|---|---|
| Plan | requirements | requirements-analyst (Opus) | `intent.md` | human |
| Design | design | architect (Opus) | `spec.md` | human |
| Build | planning | architect (Opus) | `plan.md` | human if high risk |
| Build | tests first | test-engineer (Sonnet) | failing tests | a test file was added |
| Build | build / fix | builder (Opus) | code | |
| Test | verify | none: the engine runs your commands | pass or fail | lint, typecheck, test, build, security |
| Test | review, in parallel | security (Opus), code, plus UX, UI, data when relevant | `reviews/*.md` | all must pass |
| Test | QA | qa-engineer (Sonnet), Selenium and read-only DB | `reviews/qa.md` | must pass |
| Deploy | approval | approver (Opus) | `reviews/approver.md` | approve or escalate |
| Deploy | release | release-manager (Sonnet) | PR, `release.md` | human, always (it permits the push) |
| Deploy | deploy (optional) | engine: deploy, smoke, rollback | | human, always |
| Maintain | incident | incident-analyst (Sonnet) | new story | you decide to run it |

A new story fetches `baseBranch` and starts branch `sdlc/<KEY>` from the remote's latest commit. Offline or with no remote it uses the local branch, and it warns when local commits are left out. Artifacts are committed on that branch under `docs/sdlc/<KEY>/`. Each story has its own worktree, so several can run at once. Run state lives in `.sdlc/`, which is excluded from Git, so it never blocks a merge. The factory never merges.

**Loops are capped.** A failed verify gets 3 fix rounds and failed review or QA gets 2, then the run stops at `needs-human`. After a fix, verify reruns, then security, code and every reviewer that did not pass.

**High risk** means a change to authentication, billing, payments, migrations, infrastructure, CI, dependency manifests or the factory config, an acceptance test deleted or changed after it was written, or more than 600 changed lines. An approver escalation also waits for your `release` approval or rejection.

## MCP tools

Connect these yourself; the plugin bundles no servers or credentials.

| Tool | Used for | Without it |
|---|---|---|
| Jira / Atlassian | read the story, comment, move status | give a story file or text |
| Git host | open the PR | release notes list the commands |
| Selenium | UI checks in QA | UI criteria cannot pass QA |
| Database | confirm schema, check data effects | agents work from code only |

Use a **read-only database account**, and point QA at a local or test environment only.

## Configuration

`sdlc.config.json` overrides the defaults in `scripts/config.mjs`: `baseBranch`, `protectedBranches`, `commands`, `gates` (`always`, `high-risk`, `never`; the release gate is always on in `pr` mode), `limits`, `models`, `policies`, `paths`, `maxDiffLines`, `release.mode` (`pr` or `branch`). On a mixed Windows and Unix team, a command can be `{ "win32": "gradlew.bat test", "default": "./gradlew test" }`. Any `models` entry can be `fable` if your account has usage credits for it.

## Guardrails and their limits

- Approvals are recorded only by a hook that reads what you type.
- **Nothing is pushed without a human.** A story branch can be pushed only after you type `/sdlc-factory:approve <KEY> release`. Any other push Claude attempts in a factory repository asks you first.
- In any repository that uses the factory, run or no run, Claude cannot push to `main`, `master`, the base branch or anything listed in `protectedBranches`, including a plain `git push` while on one of them. Your own terminal is not affected, so turn on branch protection on the server too.
- While a run is active, hooks block edits to factory state and config, force pushes, merges, write operations through database MCP tools, and, for the file editing tools only, builder changes to existing tests and agent writes outside the worktree. With no run active, a config change asks you first.
- Tracked files changed after verification are reverted before a verdict is recorded; a copy is kept as a patch in `.sdlc/runs/<KEY>/`.
- The engine runs the quality commands itself and ties results to a commit.

These are guardrails against mistakes and injected instructions, **not a sandbox**. The shell and SQL checks match text patterns and can be bypassed. Reviewer and QA verdicts are recorded by the orchestrating model from the agent's report. Keep branch protection, CI, least-privilege credentials and human PR review.

## Not included

Playbook items you would add in your own CI or monitoring: scheduled evals of agent configuration, review on every PR by GitHub Actions, control-band monitoring that opens incidents by itself, and managed settings.

A full run starts about ten agents, several of them Opus, so expect significant token use. Start with a small story.

## Test

```
node --test tests/factory.test.mjs
```
