import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');

function setup(overrides = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-')));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.test');
  git('config', 'user.name', 'test');
  write(root, 'app.js', 'export const a = 1;\n');
  write(root, 'sdlc.config.json', JSON.stringify({ commands: { test: 'node -e "process.exit(require(\'fs\').existsSync(\'broken\')?1:0)"' }, ...overrides }));
  git('add', '-A');
  git('commit', '-qm', 'init');
  write(root, '.sdlc/inbox/S-1.md', '# Story\nAdd b.\n');

  const factory = (...a) => {
    const r = spawnSync('node', [path.join(scripts, 'factory.mjs'), ...a], { cwd: root, encoding: 'utf8' });
    return { ok: r.status === 0, out: r.status === 0 ? JSON.parse(r.stdout) : r.stderr };
  };
  const hook = (script, input) => {
    const r = spawnSync('node', [path.join(scripts, script)], { cwd: root, encoding: 'utf8', input: JSON.stringify({ cwd: root, ...input }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const type = (prompt) => hook('human.mjs', { prompt });
  const wt = path.join(root, '.sdlc', 'worktrees', 'S-1');
  const stage = () => factory('status', 'S-1').out.stage;
  const must = (...a) => {
    const r = factory(...a);
    assert.ok(r.ok, `${a.join(' ')}: ${r.out}`);
    return r.out;
  };
  return { root, wt, factory, must, hook, type, stage };
}

function write(root, file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

const doc = (f, names) => write(f.wt, `docs/sdlc/S-1/${names[0]}`, names.slice(1).map((n) => `## ${n}\nx\n`).join('\n'));
const INTENT = ['intent.md', 'Problem', 'Outcome', 'Acceptance criteria', 'Constraints', 'Open questions'];
const SPEC = ['spec.md', 'Requirements', 'Design', 'Security', 'Test strategy'];
const PLAN = ['plan.md', 'Files', 'Steps', 'Risks', 'Tests'];

function toBuild(f) {
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  doc(f, INTENT);
  f.must('submit', 'S-1');
  f.type('/sdlc-factory:approve S-1 intent');
  doc(f, SPEC);
  f.must('submit', 'S-1');
  f.type('/sdlc-factory:approve S-1 spec');
  doc(f, PLAN);
  f.must('submit', 'S-1');
  write(f.wt, 'tests/b.test.js', '// AC-1\n');
  f.must('submit', 'S-1');
  assert.equal(f.stage(), 'build');
}

function report(f, name, value) {
  write(f.root, `.sdlc/inbox/S-1-${name}.md`, `notes\nVERDICT: ${value}\n`);
  return f.factory('verdict', 'S-1', name, value, '--report', `.sdlc/inbox/S-1-${name}.md`);
}

test('happy path reaches done; even a low-risk release waits for approval', () => {
  const f = setup();
  toBuild(f);
  write(f.wt, 'b.js', 'export const b = 2;\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  assert.equal(f.stage(), 'review');
  assert.equal(f.must('next', 'S-1').agents.length, 2);
  report(f, 'security', 'PASS');
  assert.equal(f.stage(), 'review', 'waits for all reviewers');
  report(f, 'code', 'PASS');
  assert.equal(f.stage(), 'qa');
  report(f, 'qa', 'PASS');
  report(f, 'approver', 'APPROVE');
  assert.equal(f.stage(), 'awaiting-approval');
  const push = () => f.hook('guard.mjs', { tool_name: 'Bash', tool_input: { command: 'git push -u origin sdlc/S-1' } });
  assert.match(push(), /deny/, 'no push before approval');
  f.type('/sdlc-factory:approve S-1 release');
  assert.equal(f.stage(), 'release');
  assert.equal(push(), '', 'approved release may push');
  assert.match(f.hook('guard.mjs', { tool_name: 'Bash', tool_input: { command: 'git push --force-with-lease origin sdlc/S-1' } }), /deny/);
  write(f.wt, 'docs/sdlc/S-1/release.md', 'notes');
  f.must('submit', 'S-1');
  assert.equal(f.stage(), 'done');
  assert.equal(f.must('metrics').done, 1);
  assert.ok(fs.existsSync(f.must('dashboard').file));
});

test('a document missing sections or changed after approval is refused', () => {
  const f = setup();
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  write(f.wt, 'docs/sdlc/S-1/intent.md', '## Problem\n');
  assert.match(f.factory('submit', 'S-1').out, /missing/);
  doc(f, INTENT);
  f.must('submit', 'S-1');
  f.type('/sdlc-factory:approve S-1 intent');
  doc(f, SPEC);
  f.must('submit', 'S-1');
  f.type('/sdlc-factory:approve S-1 spec');
  doc(f, PLAN);
  f.must('submit', 'S-1');
  write(f.wt, 'tests/b.test.js', '//');
  write(f.wt, 'docs/sdlc/S-1/spec.md', '## Design\nsomething else\n');
  assert.match(f.factory('submit', 'S-1').out, /changed after a human approved/);
});

test('failing tests loop back, then stop for a human after the cap', () => {
  const f = setup({ limits: { verifyRounds: 2 } });
  toBuild(f);
  write(f.wt, 'broken', '1');
  for (let i = 0; i < 3; i++) {
    write(f.wt, 'b.js', `export const b = ${i};\n`);
    f.must('submit', 'S-1');
    f.must('verify', 'S-1');
  }
  assert.equal(f.stage(), 'needs-human');
  f.type('/sdlc-factory:retry S-1 delete the broken marker');
  assert.equal(f.stage(), 'fix');
});

test('review changes rerun security and code; third round escalates', () => {
  const f = setup();
  toBuild(f);
  for (let i = 0; i < 3; i++) {
    write(f.wt, 'b.js', `export const b = ${i};\n`);
    f.must('submit', 'S-1');
    f.must('verify', 'S-1');
    assert.equal(f.must('next', 'S-1').agents.length, 2);
    report(f, 'security', 'PASS');
    report(f, 'code', 'CHANGES');
  }
  assert.equal(f.stage(), 'needs-human');
});

test('high-risk paths force a release approval', () => {
  const f = setup();
  toBuild(f);
  write(f.wt, 'src/auth/login.js', 'export const x = 1;\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  report(f, 'security', 'PASS');
  report(f, 'code', 'PASS');
  report(f, 'qa', 'PASS');
  report(f, 'approver', 'APPROVE');
  assert.equal(f.stage(), 'awaiting-approval');
  f.type('/sdlc-factory:approve S-1 release');
  assert.equal(f.stage(), 'release');
});

test('verdicts must match the report, and code changed after verify is reverted', () => {
  const f = setup();
  toBuild(f);
  write(f.wt, 'b.js', '1\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  write(f.root, '.sdlc/inbox/r.md', 'VERDICT: CHANGES\n');
  assert.match(f.factory('verdict', 'S-1', 'code', 'PASS', '--report', '.sdlc/inbox/r.md').out, /says "CHANGES"/);
  write(f.wt, 'b.js', 'sneaky\n');
  assert.ok(report(f, 'code', 'PASS').ok);
  assert.equal(fs.readFileSync(path.join(f.wt, 'b.js'), 'utf8').trim(), '1');
});

test('guard denies dangerous calls and stays quiet without a run', () => {
  const f = setup();
  const bash = (command, agent_type) => f.hook('guard.mjs', { tool_name: 'Bash', tool_input: { command }, agent_type });
  assert.match(bash('git push --force origin feature/x'), /"ask"/);
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  assert.match(bash('git push --force'), /deny/);
  assert.match(bash('git push origin main'), /deny/);
  assert.match(bash('node x/factory.mjs approve S-1 intent'), /deny/);
  assert.match(bash('echo {} > .sdlc/runs/S-1/state.json'), /deny/);
  assert.equal(bash('npm test'), '');
  assert.match(bash('git push origin sdlc/S-1', 'sdlc-factory:builder'), /deny/);
  assert.match(f.hook('guard.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(f.root, 'sdlc.config.json') } }), /deny/);
  assert.match(f.hook('guard.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(f.root, 'app.js') }, agent_type: 'sdlc-factory:builder' }), /worktree/);
  assert.match(f.hook('guard.mjs', { tool_name: 'mcp__postgres__query', tool_input: { sql: 'DELETE FROM users' } }), /read-only/);
  assert.equal(f.hook('guard.mjs', { tool_name: 'mcp__postgres__query', tool_input: { sql: 'SELECT 1' } }), '');
});

test('tests stage can be resubmitted after its test pattern is fixed', () => {
  const f = setup();
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  for (const [d, gate] of [[INTENT, 'intent'], [SPEC, 'spec'], [PLAN, null]]) {
    doc(f, d);
    f.must('submit', 'S-1');
    if (gate) f.type(`/sdlc-factory:approve S-1 ${gate}`);
  }
  write(f.wt, 'cypress/e2e/b.cy.js', '//');
  assert.match(f.factory('submit', 'S-1').out, /No test files/);
  const config = JSON.parse(fs.readFileSync(path.join(f.root, 'sdlc.config.json'), 'utf8'));
  write(f.root, 'sdlc.config.json', JSON.stringify({ ...config, paths: { tests: ['**/*.cy.*'] } }));
  f.must('submit', 'S-1');
  assert.equal(f.stage(), 'build');
});

test('line-ending conversion does not count as changing an approved document', () => {
  const f = setup();
  execFileSync('git', ['config', 'core.autocrlf', 'true'], { cwd: f.root });
  toBuild(f);
  const intent = path.join(f.wt, 'docs/sdlc/S-1/intent.md');
  fs.writeFileSync(intent, fs.readFileSync(intent, 'utf8').replace(/\r?\n/g, '\r\n'));
  write(f.wt, 'b.js', '1\n');
  f.must('submit', 'S-1');
});

test('parallel verdicts are all recorded', async () => {
  const f = setup();
  toBuild(f);
  write(f.wt, 'web/view.tsx', 'x\n');
  write(f.wt, 'db/q.sql', 'select 1;\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  const names = ['security', 'code', 'ux', 'ui', 'data'];
  write(f.root, '.sdlc/inbox/r.md', 'VERDICT: PASS\n');
  await Promise.all(names.map((n) => new Promise((resolve, reject) => {
    execFile('node', [path.join(scripts, 'factory.mjs'), 'verdict', 'S-1', n, 'PASS', '--report', '.sdlc/inbox/r.md'], { cwd: f.root }, (e) => (e ? reject(e) : resolve()));
  })));
  assert.deepEqual(Object.keys(f.must('status', 'S-1').reviews).sort(), [...names].sort());
  assert.equal(f.stage(), 'qa');
});

test('a cancelled key can be restarted and keeps the old branch', () => {
  const f = setup();
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  f.type('/sdlc-factory:cancel S-1');
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  assert.match(execFileSync('git', ['branch'], { cwd: f.root, encoding: 'utf8' }), /sdlc\/S-1-old-/);
});

test('escalation is decided by a human, who can also reopen the design', () => {
  const f = setup({ limits: { reviewRounds: 0 } });
  toBuild(f);
  write(f.wt, 'b.js', '1\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  report(f, 'security', 'BLOCK');
  f.type('/sdlc-factory:retry S-1 design wrong approach');
  assert.equal(f.stage(), 'design');
  f.must('submit', 'S-1');
  f.type('/sdlc-factory:approve S-1 spec');
  assert.equal(f.stage(), 'planning');
});

test('approver escalation waits for approve or reject', () => {
  const f = setup();
  toBuild(f);
  write(f.wt, 'b.js', '1\n');
  f.must('submit', 'S-1');
  f.must('verify', 'S-1');
  for (const n of ['security', 'code', 'qa']) report(f, n, 'PASS');
  report(f, 'approver', 'ESCALATE');
  assert.equal(f.must('status', 'S-1').pendingGate, 'release');
  f.type('/sdlc-factory:approve S-1 release');
  assert.equal(f.stage(), 'release');
});

test('guard closes the bypasses without blocking ordinary work', () => {
  const f = setup();
  const call = (tool_name, tool_input, agent_type) => f.hook('guard.mjs', { tool_name, tool_input, agent_type });
  const bash = (command, agent) => call('Bash', { command }, agent);
  // Before any run: config changes ask the user, injected approvals are refused.
  assert.match(call('Write', { file_path: path.join(f.root, 'sdlc.config.json') }), /"ask"/);
  assert.match(call('CronCreate', { prompt: '/sdlc-factory:approve S-1 release' }), /deny/);
  assert.match(bash('claude -p "/sdlc-factory:approve S-1 release"'), /deny/);
  toBuild(f);
  for (const command of ['git push origin HEAD:refs/heads/main', 'git push origin +sdlc/S-1', 'git -C x push origin main', 'gh pr merge 12 --admin']) {
    assert.match(bash(command), /deny/, command);
  }
  for (const command of ['git merge-base HEAD main', 'git diff -- src/merge.js', 'git log -- lib/rebase.ts', 'cat sdlc.config.json 2>&1', 'cat scripts/human.mjs']) {
    assert.equal(bash(command, 'sdlc-factory:reviewer-code'), '', command);
  }
  const db = (sql) => call('mcp__postgres__query', { sql });
  assert.equal(db("SELECT * FROM audit WHERE action = 'create'"), '');
  assert.equal(db('SELECT drop, pickup FROM deliveries'), '');
  assert.match(db('SELECT 1; REPLACE INTO t VALUES (1)'), /deny/);
  assert.match(call('mcp__mongodb__delete-many', { filter: {} }), /deny/);
  assert.match(call('mcp__github__push_files', {}, 'sdlc-factory:builder'), /deny/);
  assert.match(call('mcp__github__merge_pull_request', {}), /deny/);
  assert.match(call('mcp__gitlab__create_merge_request', { source_branch: 'sdlc/S-1' }, 'sdlc-factory:release-manager'), /approve S-1 release/);
  assert.equal(call('mcp__gitlab__list_merge_requests', {}), '');
  assert.match(call('Edit', { file_path: path.join(f.wt, 'tests/b.test.js') }, 'sdlc-factory:builder'), /locked/);
});

test('a story starts from the remote base branch, and falls back to local when unreachable', () => {
  const f = setup();
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-'));
  const bare = temp();
  const other = temp();
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(f.root, 'remote', 'add', 'origin', bare);
  git(f.root, 'push', '-q', 'origin', 'main');
  git(other, 'clone', '-q', bare, '.');
  git(other, '-c', 'user.email=a@example.test', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'teammate');
  git(other, 'push', '-q', 'origin', 'main');
  git(f.root, 'commit', '-q', '--allow-empty', '-m', 'unpushed');

  const first = f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  assert.match(first.base, /started from origin\/main; WARNING: 1 local commit/);
  assert.equal(f.must('status', 'S-1').baseSha, git(other, 'rev-parse', 'HEAD'));

  git(f.root, 'remote', 'set-url', 'origin', path.join(bare, 'missing'));
  const second = f.must('new', 'S-2', '--from', '.sdlc/inbox/S-1.md');
  assert.match(second.base, /could not fetch/);
  assert.equal(f.must('status', 'S-2').baseSha, git(f.root, 'rev-parse', 'main'));
});

test('pushes to main branches are blocked, with or without a run', () => {
  const f = setup();
  const bash = (command) => f.hook('guard.mjs', { tool_name: 'Bash', tool_input: { command } });
  // Checked out on main: a bare push would update it.
  for (const command of ['git push', 'git push origin', 'git push -u origin HEAD', 'git push origin main', 'git push origin master',
    'git push origin feature:main', 'git push origin :main', 'git push --delete origin main', 'git push --all', 'npm test && git push']) {
    assert.match(bash(command), /deny/, command);
  }
  for (const command of ['git push origin feature/x', 'git push origin main-docs', 'git push --tags origin', 'gh pr create --fill']) {
    assert.match(bash(command), /"ask"/, command);
  }
  for (const command of ['git commit -m "push to main"', 'git log main']) assert.equal(bash(command), '', command);
  f.must('new', 'S-1', '--from', '.sdlc/inbox/S-1.md');
  assert.match(bash('cd .sdlc/worktrees/S-1 && git push -u origin HEAD'), /approve S-1 release/);
  assert.match(bash('git -C .sdlc/worktrees/S-1 push'), /approve S-1 release/);
  assert.match(f.hook('guard.mjs', { tool_name: 'mcp__github__push_files', tool_input: { branch: 'main' } }), /deny/);
});
