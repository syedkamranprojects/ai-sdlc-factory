---
name: status
description: Show factory runs, what is waiting on a human, delivery metrics and the HTML dashboard.
argument-hint: "[KEY]"
---

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" status $ARGUMENTS`, `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" metrics` and `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" dashboard`. Summarize each run in one line, list what is waiting on the user with the exact command to type, and give the dashboard path.
