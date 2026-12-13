---
name: init
description: Set up sdlc-factory in this repository and check which tools are connected.
disable-model-invocation: true
---

# Initialize

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" init` and show `sdlc.config.json`: base branch, commands, gates, models. Ask the user to correct anything wrong. An empty `commands.test` stops the pipeline at verification.
2. Report which MCP tools are connected: Jira/Atlassian, Git host, Selenium, database. Say what degrades without each.
3. Recommend a read-only database account for the database MCP, and `/init` if there is no CLAUDE.md.
4. Mention that `policies` can list Markdown files (security, UX, compliance) that every analyst and reviewer applies.
