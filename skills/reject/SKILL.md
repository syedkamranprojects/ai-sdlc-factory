---
name: reject
description: Send a pending gate back with your reason.
argument-hint: "<KEY> <gate> <reason>"
disable-model-invocation: true
---

The user typed: `/sdlc-factory:reject $ARGUMENTS`

A hook has already processed this and added a `[sdlc-factory] RECORDED` or `NOT RECORDED` line to the context. Do not try to record it yourself.

- If there is no such line, ask the user to type the full form `/sdlc-factory:reject ...`; if they did, the hook did not run (check that plugin hooks are enabled and `node` is on PATH). Then stop.
- If NOT RECORDED, report the reason and stop.
- If RECORDED: continue the run by following the loop in ${CLAUDE_PLUGIN_ROOT}/skills/run/SKILL.md for that key.
