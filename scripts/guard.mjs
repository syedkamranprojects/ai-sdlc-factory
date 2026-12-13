#!/usr/bin/env node
// PreToolUse guard. Full rules apply only while a factory run is active; factory
// state and configuration stay protected in any repository that uses the factory.
// This is defence in depth against mistakes and injected instructions, not a sandbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { CONFIG_FILE, git, isActive, listRuns, matchesAny, repoRoot } from './lib.mjs';

const STATE = /\.sdlc[\\/]+runs/i;
const CONFIG = /sdlc\.config\.json/i;
const DECISION = /sdlc-factory:(approve|reject|retry|cancel)\b/i;
// Tools and commands that can feed text back in as if the user had typed it.
const REINJECTS = /cron|schedul|wakeup|trigger|send_?message|start_session|hand_off/i;
const HARMLESS_REDIRECT = /\d?>\s*&\d|\d?>\s*(\/dev\/null|\$null|nul\b)/gi;
const SHELL_WRITES = /(>|\b(rm|mv|cp|del|tee|sed\s+-i|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|writeFile\w*)\b)/i;
const DB_TOOL = /^mcp__.*(sql|db|database|postgres|mysql|oracle|mongo|sqlite|snowflake)/i;
const DB_WRITE_NAME = /(^|[_-])(insert|update|delete|drop|create|write|remove|upsert|replace|truncate)([_-]|[A-Z]|$)/;
const SQL_STATEMENT = /^\s*\(?\s*(insert|update|delete|merge|drop|alter|truncate|create|grant|revoke|replace|upsert|call|exec|execute|copy)\b/i;
const SQL_IN_CTE = /^\s*with\b[\s\S]*\b(insert\s+into|delete\s+from|update\s+[\w.]+\s+set)\b/i;
const PUSH_TOOL = /^mcp__.*(push_files|create_or_update_file|delete_file|create_branch|create_?pull_?request|create_merge_request)/i;
const MERGE_TOOL = /^mcp__.*?__(accept_merge_request|merge(_?(pull_?request|merge_?request|pr|branch))?)$/i;
const HOST_WRITE = /^mcp__.*(createJira|editJira|transitionJira|addComment|addOrEdit|addWorklog|createConfluence|updateConfluence|executeWrite|executeDestructive|createPullRequest|create_pull_request|create_merge_request|push_files|create_or_update_file|delete_file|create_branch)/i;
// "git <subcommand>", allowing global options such as -C <dir> or -c k=v before it.
const GIT = String.raw`\bgit(?:\.exe)?(?:\s+-[Cc]\s+(?:"[^"]*"|\S+)|\s+--[\w-]+(?:=\S+)?)*\s+`;

const gitCall = (cmd, rest) => new RegExp(GIT + rest, 'i').test(cmd);

export function writesSql(args) {
  const strings = [];
  const walk = (v) => (typeof v === 'string' ? strings.push(v) : v && typeof v === 'object' && Object.values(v).forEach(walk));
  walk(args);
  return strings.some((text) =>
    text
      .replace(/'(?:[^']|'')*'|"[^"]*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\//g, ' _ ')
      .split(';')
      .some((statement) => SQL_STATEMENT.test(statement) || SQL_IN_CTE.test(statement)),
  );
}

const deny = (reason) => ({ decision: 'deny', reason });

const currentBranch = (dir) => {
  try { return git(dir, ['symbolic-ref', '--short', 'HEAD']); } catch { return null; }
};
const unquote = (word) => word.replace(/^["']+|["')]+$/g, '');

/** What a shell command would push: branch names, following "cd" and "git -C". */
export function pushPlan(command, cwd) {
  const plan = { pushes: false, everything: false, risky: false, branches: [] };
  let dir = cwd;
  for (const segment of command.split(/&&|\|\||[;&|\n]/)) {
    const words = (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
    if (/^(cd|pushd|Set-Location)$/i.test(words[0] ?? '') && words[1]) dir = path.resolve(dir, words.at(-1));
    const start = words.findIndex((w) => /(^|[\\/(])git(\.exe)?$/i.test(w));
    if (start === -1) continue;
    let i = start + 1;
    let repo = dir;
    while (words[i]?.startsWith('-')) {
      if (words[i] === '-C') repo = path.resolve(repo, words[i + 1] ?? '.');
      i += ['-C', '-c'].includes(words[i]) ? 2 : 1;
    }
    if (words[i] !== 'push') continue;
    const args = words.slice(i + 1).filter((w) => !/^\d?>/.test(w));
    plan.pushes = true;
    if (args.some((a) => a === '--all' || a === '--mirror')) plan.everything = true;
    // Deleting, forcing or sending tags is never covered by a release approval.
    if (args.some((a) => /^(-f|-d|--force.*|--delete|--tags|--follow-tags)$/.test(a) || /^[+:]/.test(a))) plan.risky = true;
    const positional = args.filter((a) => !a.startsWith('-'));
    // With no refspec git pushes the branch that is checked out.
    const refspecs = positional.length > 1 ? positional.slice(1) : args.includes('--tags') ? [] : ['HEAD'];
    for (const spec of refspecs) {
      let target = spec.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
      if (target === 'HEAD' || target === '@') target = currentBranch(repo);
      plan.branches.push(target ?? '(unknown)');
    }
  }
  return plan;
}

/** True only for a story branch whose release a human approved and whose code has not changed since. */
function releaseApproved(root, runs, branch, artifactDir) {
  const run = runs.find((r) => r.branch === branch);
  if (run?.stage !== 'release' || !run.approvals.release) return false;
  try {
    return !git(root, ['diff', '--name-only', run.approvals.release.sha, run.branch, '--', '.', `:(exclude)${artifactDir}`]);
  } catch {
    return false;
  }
}

/** Every push needs a human: a typed release approval for story branches, a prompt for anything else. */
function pushPermission(input, root, runs) {
  const { tool_name: tool = '', tool_input: args = {} } = input;
  const { artifactDir } = loadConfig(root);
  let branches;
  let risky = false;
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = String(args.command ?? '');
    const plan = pushPlan(command, input.cwd ?? root);
    const opensPr = /\bgh(\.exe)?\s+pr\s+create\b/i.test(command);
    if (!plan.pushes && !opensPr) return null;
    branches = plan.pushes ? plan.branches : [currentBranch(input.cwd ?? root)];
    risky = plan.risky;
  } else if (PUSH_TOOL.test(tool)) {
    branches = [String(args.branch ?? args.head ?? args.source_branch ?? '(unknown)').replace(/^refs\/heads\//, '')];
    risky = /delete/i.test(tool);
  } else return null;

  if (!risky && branches.length && branches.every((b) => releaseApproved(root, runs, b, artifactDir))) return null;
  const story = runs.find((r) => branches.includes(r.branch));
  if (story) return deny(`Branch ${story.branch} may be pushed only after a human types /sdlc-factory:approve ${story.key} release.`);
  return { decision: 'ask', reason: `This pushes ${branches.join(', ') || 'tags'} to a remote. Nothing is pushed without your approval.` };
}

/** Returns {decision, reason} to deny or escalate a tool call, or null to stay out of the way. */
export function decide(input, root, runs, inUse = true) {
  const verdict = rules(input, root, runs, inUse);
  return verdict ?? (inUse ? pushPermission(input, root, runs) : null);
}

function rules(input, root, runs, inUse) {
  const { tool_name: tool = '', tool_input: args = {}, agent_type: agent = '' } = input;
  const role = agent.startsWith('sdlc-factory:') ? agent.slice('sdlc-factory:'.length) : null;
  const isShell = tool === 'Bash' || tool === 'PowerShell';
  const cmd = isShell ? String(args.command ?? '') : '';
  const active = runs.length > 0;

  if ((REINJECTS.test(tool) && DECISION.test(JSON.stringify(args))) || DECISION.test(cmd)) {
    return deny('Approvals come only from the user typing the command.');
  }
  if (!inUse) return null;

  // Main branches are protected in every repository that uses the factory, run or no run.
  const config = loadConfig(root);
  const guarded = new Set([...config.protectedBranches, config.baseBranch].map((b) => b.toLowerCase()));
  const isProtected = (branch) => guarded.has(String(branch).replace(/^refs\/heads\//, '').toLowerCase());
  if (isShell) {
    const plan = pushPlan(cmd, input.cwd ?? root);
    const target = plan.everything ? 'every branch' : plan.branches.find(isProtected);
    if (target) return deny(`Pushing to ${target} is blocked. Push a feature branch and open a pull request.`);
  } else if (/^mcp__.*(push_files|create_or_update_file|delete_file)/i.test(tool) && isProtected(args.branch ?? config.baseBranch)) {
    return deny('Writing straight to a main branch is blocked. Use a feature branch and a pull request.');
  }
  // With no run active the user may still ask for config help, so prompt them instead of refusing.
  const configChange = () => (active ? deny('Gate configuration cannot change while a run is active.') : { decision: 'ask', reason: `This changes ${CONFIG_FILE}, which controls factory gates and the commands it runs.` });

  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    const file = path.resolve(input.cwd ?? root, args.file_path ?? args.notebook_path ?? '');
    if (STATE.test(file)) return deny('Factory state can only be changed by the engine.');
    if (CONFIG.test(path.basename(file))) return configChange();
    if (!role || !active || (inside(os.tmpdir(), file) && !inside(root, file))) return null;
    const run = runs.find((r) => inside(path.join(root, r.worktree), file));
    if (!run) return deny(`The ${role} agent may only write inside its story worktree.`);
    const relative = path.relative(path.join(root, run.worktree), file);
    if (role === 'builder' && ['build', 'fix'].includes(run.stage) && fs.existsSync(file) && matchesAny(relative, loadConfig(root).paths.tests)) {
      return deny('Existing tests are locked while building. Fix the production code. If a test is genuinely wrong, report it instead.');
    }
    return null;
  }

  if (isShell) {
    if (/factory\.mjs["']?\s+(approve|reject|retry|cancel|human)\b|\bhumanDecision\b|\bnode(\.exe)?\b[^;&|]*human\.mjs|\|\s*node\b[^;&|]*human\.mjs/i.test(cmd)) return deny('Approvals come only from the user typing the command.');
    const writes = SHELL_WRITES.test(cmd.replace(HARMLESS_REDIRECT, ''));
    if (writes && STATE.test(cmd)) return deny('Do not modify factory state from the shell.');
    if (writes && CONFIG.test(cmd)) return configChange();
    if (!active) return null;
    if (gitCall(cmd, String.raw`push\b[^|;&]*(\s--force(?!-with-lease)\b|\s-f\b|\s\+[\w/.-])`)) return deny('Force push is blocked while a factory run is active.');
    if (/\bgh(\.exe)?\s+(pr\s+merge|api\b[^|;&]*\/merges?\b)/i.test(cmd)) return deny('The factory never merges. A person merges the pull request.');
    if (role && gitCall(cmd, String.raw`(merge|rebase|reset\s+--hard)(?![\w-])`)) return deny('Factory agents may not merge, rebase or hard-reset.');
    if (role && role !== 'release-manager' && gitCall(cmd, String.raw`push(?![\w-])`)) return deny('Only the release manager may push.');
    return null;
  }

  if (!active) return null;
  if (DB_TOOL.test(tool) && (DB_WRITE_NAME.test(tool.split('__').pop()) || writesSql(args))) {
    return deny('Database access is read-only while a factory run is active. Schema and data changes go into reviewed migration files.');
  }
  if (MERGE_TOOL.test(tool)) return deny('The factory never merges. A person merges the pull request.');
  if (role && role !== 'release-manager' && HOST_WRITE.test(tool)) return deny(`The ${role} agent may not write to the tracker or repository host.`);
  return null;
}

function inside(dir, file) {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const root = repoRoot(input.cwd ?? process.cwd());
  const inUse = Boolean(root) && (fs.existsSync(path.join(root, '.sdlc')) || fs.existsSync(path.join(root, CONFIG_FILE)));
  const verdict = decide(input, root ?? process.cwd(), inUse ? listRuns(root).filter(isActive) : [], inUse);
  if (!verdict) return;
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: `[sdlc-factory] ${verdict.reason}` } }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    main();
  } catch (e) {
    // Fail closed: exit code 2 blocks the call and shows why.
    console.error(`[sdlc-factory] guard error: ${e.message}`);
    process.exit(2);
  }
}
