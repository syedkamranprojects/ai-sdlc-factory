---
name: cancel
description: Cancel a factory run. The branch and worktree are kept.
argument-hint: "<KEY> [reason]"
disable-model-invocation: true
---

The user typed: `/sdlc-factory:cancel $ARGUMENTS`

A hook has already processed this and added a `[sdlc-factory] RECORDED` or `NOT RECORDED` line to the context. Do not try to record it yourself.

- If there is no such line, ask the user to type the full form `/sdlc-factory:cancel ...`; if they did, the hook did not run (check that plugin hooks are enabled and `node` is on PATH). Then stop.
- If NOT RECORDED, report the reason and stop.
- If RECORDED: confirm it and tell the user how to remove the worktree (git worktree remove .sdlc/worktrees/<KEY>). Do not remove it yourself.
