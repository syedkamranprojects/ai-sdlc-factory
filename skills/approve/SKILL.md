---
name: approve
description: Human approval of a pending gate (intent, spec, plan, release, deploy).
argument-hint: "<KEY> <gate> [note]"
disable-model-invocation: true
---

The user typed: `/sdlc-factory:approve $ARGUMENTS`

A hook has already processed this and added a `[sdlc-factory] RECORDED` or `NOT RECORDED` line to the context. Do not try to record it yourself.

- If there is no such line, ask the user to type the full form `/sdlc-factory:approve ...`; if they did, the hook did not run (check that plugin hooks are enabled and `node` is on PATH). Then stop.
- If NOT RECORDED, report the reason and stop.
- If RECORDED: continue the run by following the loop in ${CLAUDE_PLUGIN_ROOT}/skills/run/SKILL.md for that key.
