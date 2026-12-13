#!/usr/bin/env node
// UserPromptSubmit hook: the only path that records approve / reject / retry / cancel.
// It reads what the user typed, so a model cannot grant its own approval.
import fs from 'node:fs';
import { humanDecision } from './factory.mjs';
import { repoRoot } from './lib.mjs';

const COMMAND = /^\s*\/sdlc-factory:(approve|reject|retry|cancel)\b[ \t]*([^\s]*)[ \t]*([^\s]*)[ \t]*([\s\S]*)$/;

export function parseCommand(prompt) {
  const m = String(prompt ?? '').match(COMMAND);
  if (!m) return null;
  const [, decision, key, gate, note] = m;
  return { decision, key, gate, note: note.trim() };
}

const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
const command = parseCommand(input.prompt);
if (command) {
  let message;
  try {
    const root = repoRoot(input.cwd ?? process.cwd());
    const state = humanDecision(root, command.key, command.decision, command.gate, command.note);
    message = `[sdlc-factory] RECORDED: ${command.decision} on ${command.key}. It is now at stage "${state.stage}".`;
  } catch (e) {
    message = `[sdlc-factory] NOT RECORDED: ${e.message}`;
  }
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: message } }));
}
