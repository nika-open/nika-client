import { afterEach, expect, test } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

/* A publication runs from its release tag: release-tag.yml tags the merged
   train's main commit and dispatches release.yml on that tag, release.yml
   publishes only from refs/tags/v<version> naming a main commit, and
   release-finalize.yml creates the GitHub Release on the existing tag. */

const scratch = [];
const read = (file) => readFile(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
const tagWorkflow = await read('release-tag.yml');
const releaseWorkflow = await read('release.yml');
const finalizeWorkflow = await read('release-finalize.yml');

function stepScript(workflow, name) {
  const step = workflow.split(`      - name: ${name}\n`)[1].split('\n      - ')[0];
  return step.split('        run: |\n')[1]
    .split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n');
}

const tagScript = stepScript(tagWorkflow, 'Tag the train, then release from the tag');
const bindScript = stepScript(releaseWorkflow, 'Publication runs from its release tag');

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function scratchDir(prefix) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

const MAIN_SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);

async function tagTrain({ version, repoVersion = version, taggedSha }) {
  const dir = await scratchDir('nika-release-tag-');
  const gh = [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$CALL_LOG"',
    'case "$1 $2" in',
    '  "api repos/nika-open/nika-client/commits/tags/"*)',
    '    [ -n "$FAKE_TAGGED_SHA" ] || exit 1',
    '    printf "%s\\n" "$FAKE_TAGGED_SHA" ;;',
    '  "api repos/nika-open/nika-client/git/refs") ;;',
    '  "workflow run") ;;',
    '  *) exit 64 ;;',
    'esac',
  ].join('\n');
  const node = '#!/bin/sh\npython3 -c \'import json;print(json.load(open("package.json"))["version"])\'';
  await writeFile(path.join(dir, 'gh'), `${gh}\n`, { mode: 0o755 });
  await writeFile(path.join(dir, 'node'), `${node}\n`, { mode: 0o755 });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: repoVersion }));
  const log = path.join(dir, 'calls');
  await writeFile(log, '');
  const summary = path.join(dir, 'summary');
  const result = spawnSync('/bin/bash', ['-c', tagScript], {
    cwd: dir,
    env: {
      PATH: `${dir}:/usr/bin:/bin`,
      GH_TOKEN: 'fixture-only',
      GITHUB_REPOSITORY: 'nika-open/nika-client',
      GITHUB_SHA: MAIN_SHA,
      GITHUB_STEP_SUMMARY: summary,
      VERSION: version,
      FAKE_TAGGED_SHA: taggedSha ?? '',
      CALL_LOG: log,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  return { ...result, calls: (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean) };
}

const lookup = 'api repos/nika-open/nika-client/commits/tags/v0.127.0 --jq .sha';
const dispatch = 'workflow run release.yml --repo nika-open/nika-client --ref v0.127.0 -f version=0.127.0';

test('an untagged train is tagged at its main commit, then released from the tag', async () => {
  const result = await tagTrain({ version: '0.127.0' });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([
    lookup,
    `api repos/nika-open/nika-client/git/refs -f ref=refs/tags/v0.127.0 -f sha=${MAIN_SHA}`,
    dispatch,
  ]);
});

test('a tag that already names the main commit is reused', async () => {
  const result = await tagTrain({ version: '0.127.0', taggedSha: MAIN_SHA });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, dispatch]);
});

test('a tag that names another commit refuses the train and dispatches nothing', async () => {
  const result = await tagTrain({ version: '0.127.0', taggedSha: OTHER_SHA });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`v0.127.0 already names ${OTHER_SHA}, not ${MAIN_SHA}`);
  expect(result.calls).toEqual([lookup]);
});

test.each(['0.127', '1.0.0', '0.127.0-rc.1', '0.127.0 extra', ''])(
  'version %j is refused before any call',
  async (version) => {
    const result = await tagTrain({ version, repoVersion: '0.127.0' });
    expect(result.status).toBe(1);
    expect(result.calls).toEqual([]);
  },
);

test('a main commit that prepares another version is refused before any call', async () => {
  const result = await tagTrain({ version: '0.127.0', repoVersion: '0.126.1' });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('main prepares 0.126.1, not 0.127.0');
  expect(result.calls).toEqual([]);
});

function git(cwd, ...args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

async function releaseRepo() {
  const dir = await scratchDir('nika-release-ref-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'first');
  const first = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'train');
  const train = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'tag', 'v0.127.0', train);
  git(dir, 'update-ref', 'refs/remotes/origin/main', train);
  git(dir, 'checkout', '-q', '-b', 'side', first);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'off main');
  const side = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'tag', 'v0.128.0', side);
  return { dir, first, train, side };
}

function bind(dir, { ref, sha, version, dryRun = 'false' }) {
  return spawnSync('/bin/bash', ['-c', bindScript], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GITHUB_REF: ref,
      GITHUB_SHA: sha,
      VERSION: version,
      DRY_RUN: dryRun,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
}

test('release.yml runs from a tag that names the dispatched main commit', async () => {
  const { dir, train } = await releaseRepo();
  const result = bind(dir, { ref: 'refs/tags/v0.127.0', sha: train, version: '0.127.0' });
  expect(result.status, result.stderr + result.stdout).toBe(0);
});

test('release.yml refuses a tag run whose commit is not the tagged one', async () => {
  const { dir, first, train } = await releaseRepo();
  const result = bind(dir, { ref: 'refs/tags/v0.127.0', sha: first, version: '0.127.0' });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`v0.127.0 names ${train}, not the dispatched ${first}`);
});

test('release.yml refuses a tag that names a commit off main', async () => {
  const { dir, side } = await releaseRepo();
  const result = bind(dir, { ref: 'refs/tags/v0.128.0', sha: side, version: '0.128.0' });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('v0.128.0 names a commit that is not on main');
});

test('release.yml on main only dry-runs', async () => {
  const { dir, train } = await releaseRepo();
  const dry = bind(dir, { ref: 'refs/heads/main', sha: train, version: '0.127.0', dryRun: 'true' });
  expect(dry.status, dry.stderr + dry.stdout).toBe(0);
  const real = bind(dir, { ref: 'refs/heads/main', sha: train, version: '0.127.0' });
  expect(real.status).toBe(1);
  expect(real.stdout).toContain('a publication runs from its release tag: dispatch release-tag.yml');
});

test('release.yml refuses any other ref', async () => {
  const { dir, side } = await releaseRepo();
  const result = bind(dir, { ref: 'refs/heads/side', sha: side, version: '0.128.0' });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('not refs/heads/side');
});

test('only the release tag reaches npm, and the tag exists before publication', () => {
  expect(tagWorkflow).toContain("    if: github.ref == 'refs/heads/main'\n");
  expect(releaseWorkflow).toContain(
    "    if: github.ref == 'refs/heads/main' || github.ref == format('refs/tags/v{0}', github.event.inputs.version)\n",
  );
  expect(releaseWorkflow).toContain(
    "    if: github.ref == format('refs/tags/v{0}', github.event.inputs.version) && github.event.inputs.dry_run != 'true'\n",
  );
  expect(releaseWorkflow).not.toContain("if: github.ref == 'refs/heads/main' && github.event.inputs.dry_run != 'true'");
  const finalize = stepScript(finalizeWorkflow, 'Create the GitHub Release on the release tag');
  expect(finalize).toContain('does not exist; release-tag.yml creates it before publication');
  expect(finalize).not.toMatch(/git (tag|push)\b/);
});
