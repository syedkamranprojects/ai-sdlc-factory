---
name: incident
description: Turn a production incident, alert or bug into a new factory story (maintain to plan).
argument-hint: "<incident description | JIRA-KEY>"
disable-model-invocation: true
---

Spawn the `sdlc-factory:incident-analyst` agent with: `$ARGUMENTS`. Save its story to `.sdlc/inbox/<KEY>.md` (use the Jira key, or `INC-<date>-<short-name>`), show it, and ask the user whether to start it with `/sdlc-factory:run .sdlc/inbox/<KEY>.md`. Do not fix anything here.
