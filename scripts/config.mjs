// Default configuration and per-project autodetection.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE, readJson } from './lib.mjs';

export const DEFAULTS = {
  baseBranch: 'main',
  // Claude may never push to these (baseBranch is always included).
  protectedBranches: ['main', 'master'],
  artifactDir: 'docs/sdlc',
  commands: { setup: '', lint: '', typecheck: '', test: '', build: '', security: '', deploy: '', smoke: '', rollback: '' },
  commandTimeoutMinutes: 20,
  // "always" | "high-risk" | "never"
  gates: { intent: 'always', spec: 'always', plan: 'high-risk', release: 'high-risk' },
  limits: { reviewRounds: 2, verifyRounds: 3 },
  // Set any role to "fable" if your account has access to it.
  models: {
    'requirements-analyst': 'opus',
    architect: 'opus',
    'test-engineer': 'sonnet',
    builder: 'opus',
    'reviewer-security': 'opus',
    'reviewer-code': 'sonnet',
    'reviewer-ux': 'sonnet',
    'reviewer-ui': 'sonnet',
    'reviewer-data': 'sonnet',
    'qa-engineer': 'sonnet',
    approver: 'opus',
    'release-manager': 'sonnet',
  },
  // Markdown policies every analyst and reviewer must apply.
  policies: [],
  paths: {
    ui: ['**/*.{tsx,jsx,vue,svelte,html,css,scss,less}', '**/templates/**', '**/components/**'],
    data: ['**/*.sql', '**/migrations/**', '**/*.prisma', '**/entities/**', '**/models/**'],
    tests: ['**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/test_*.py', '**/*Test.java', '**/*Tests.cs'],
    highRisk: [
      '**/auth/**', '**/*auth*.*', '**/security/**', '**/billing/**', '**/payment*/**', '**/*payment*.*',
      '**/migrations/**', '**/*.sql', '**/.github/**', '**/infra/**', '**/terraform/**', '**/*.tf',
      '**/Dockerfile*', '**/package.json', '**/pom.xml', '**/build.gradle*', '**/requirements*.txt',
      '**/pyproject.toml', '**/go.mod', '**/*.csproj', 'sdlc.config.json',
    ],
    secrets: ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/*.p12', '**/*.pfx', '**/id_rsa*'],
  },
  maxDiffLines: 600,
  release: { mode: 'pr' }, // "pr" | "branch"
};

/** globToRegex has no brace support, so expand {a,b} before matching. */
export function expandBraces(glob) {
  const m = glob.match(/\{([^{}]+)\}/);
  if (!m) return [glob];
  return m[1].split(',').flatMap((alt) => expandBraces(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length)));
}

function merge(base, over) {
  if (Array.isArray(base) || base === null || typeof base !== 'object') return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) out[k] = k in base ? merge(base[k], v) : v;
  return out;
}

export function loadConfig(root) {
  const file = path.join(root, CONFIG_FILE);
  const config = merge(DEFAULTS, fs.existsSync(file) ? readJson(file) : {});
  // A command may be a string, or { "win32": "...", "default": "..." } for mixed teams.
  for (const [name, c] of Object.entries(config.commands)) {
    if (c && typeof c === 'object') config.commands[name] = c[process.platform] ?? c.default ?? '';
  }
  for (const k of Object.keys(config.paths)) config.paths[k] = config.paths[k].flatMap(expandBraces);
  return config;
}

export function detectCommands(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  const c = {};
  if (has('package.json')) {
    const scripts = readJson(path.join(root, 'package.json')).scripts ?? {};
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
    c.setup = pm === 'npm' ? (has('package-lock.json') ? 'npm ci' : 'npm install') : `${pm} install --frozen-lockfile`;
    for (const name of ['lint', 'typecheck', 'test', 'build']) if (scripts[name]) c[name] = `${pm} run ${name}`;
  } else if (has('pom.xml')) {
    c.test = 'mvn -q test';
    c.build = 'mvn -q package -DskipTests';
  } else if (has('build.gradle') || has('build.gradle.kts')) {
    const g = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
    c.test = `${g} test`;
    c.build = `${g} assemble`;
  } else if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) {
    c.test = 'python -m pytest -q';
    if (has('requirements.txt')) c.setup = 'python -m pip install -r requirements.txt';
  } else if (has('go.mod')) {
    Object.assign(c, { test: 'go test ./...', build: 'go build ./...', lint: 'go vet ./...' });
  } else if (has('Cargo.toml')) {
    Object.assign(c, { test: 'cargo test', build: 'cargo build' });
  } else if (fs.readdirSync(root).some((f) => /\.(sln|csproj)$/.test(f))) {
    Object.assign(c, { test: 'dotnet test', build: 'dotnet build' });
  }
  return c;
}
