// Shared helpers for the engine and the hooks. Zero dependencies.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CONFIG_FILE = 'sdlc.config.json';
export const KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,60}$/;

export class FactoryError extends Error {}

export function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Root of the MAIN checkout, even when called from inside a linked worktree. */
export function repoRoot(cwd = process.cwd()) {
  let common;
  try {
    common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  } catch {
    return null;
  }
  return path.dirname(path.resolve(common));
}

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export const runsDir = (root) => path.join(root, '.sdlc', 'runs');
export const statePath = (root, key) => path.join(runsDir(root), key, 'state.json');

export function listRuns(root) {
  const dir = runsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((key) => fs.existsSync(statePath(root, key)))
    .map((key) => readJson(statePath(root, key)));
}

/** Serialises state changes: reviewer verdicts may be recorded in parallel. */
export function withLock(root, key, fn) {
  if (!KEY_RE.test(key ?? '') || !fs.existsSync(statePath(root, key))) return fn();
  const lock = path.join(runsDir(root), key, 'lock');
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch {
      let owner = 0;
      try { owner = Number(fs.readFileSync(lock, 'utf8')); } catch { continue; }
      let alive = true;
      try { if (owner) process.kill(owner, 0); } catch (e) { alive = e.code === 'EPERM'; }
      if (!alive) fs.rmSync(lock, { force: true });
      else if (Date.now() > deadline) throw new FactoryError(`Run ${key} is busy (process ${owner}). Try again when it finishes.`);
      else sleep(100);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

export const isActive = (state) => !['done', 'cancelled'].includes(state.stage);

/** Minimal glob: ** spans directories, * stays inside one segment. */
export function globToRegex(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

export function matchesAny(file, globs = []) {
  const normal = file.replace(/\\/g, '/');
  return globs.some((glob) => globToRegex(glob).test(normal));
}
