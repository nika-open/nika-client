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

const hoursAgo = (hours) => new Date(Date.now() - hours * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');

/* A run of release.yml as the runs API lists it. */
function run(id, { status = 'completed', conclusion = null, title = 'Release 0.127.0 (dry run)', sha = MAIN_SHA, branch = 'main', createdAt = hoursAgo(1) } = {}) {
  return {
    id,
    status,
    conclusion: status === 'completed' ? conclusion : null,
    display_title: title,
    head_sha: sha,
    head_branch: branch,
    created_at: createdAt,
    html_url: `https://github.com/nika-open/nika-client/actions/runs/${id}`,
  };
}

const HEAL = 'github-actions[bot]';

/* `listings` are the successive answers of the runs API, the last repeated. */
async function tagTrain({ version, repoVersion = version, taggedSha, listings = [[]], mainSha = MAIN_SHA, polls = 3, actor = 'a-maintainer' }) {
  const dir = await scratchDir('nika-release-tag-');
  const gh = [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$CALL_LOG"',
    'case "$1 $2" in',
    '  "api repos/nika-open/nika-client/commits/tags/"*)',
    '    [ -n "$FAKE_TAGGED_SHA" ] || exit 1',
    '    printf "%s\\n" "$FAKE_TAGGED_SHA" ;;',
    '  "api repos/nika-open/nika-client/actions/workflows/release.yml/runs?"*)',
    '    n=$(( $(cat "$LISTED") + 1 )); printf "%s\\n" "$n" > "$LISTED"',
    '    line=$(sed -n "${n}p" "$LISTINGS"); [ -n "$line" ] || line=$(tail -n 1 "$LISTINGS")',
    '    [ "$line" != FAIL ] || exit 1',
    '    printf "%s\\n" "$line" ;;',
    '  "api repos/nika-open/nika-client/commits/main") printf "%s\\n" "$FAKE_MAIN_SHA" ;;',
    '  "api repos/nika-open/nika-client/git/refs") ;;',
    '  "workflow run") ;;',
    '  *) exit 64 ;;',
    'esac',
  ].join('\n');
  const node = '#!/bin/sh\npython3 -c \'import json;print(json.load(open("package.json"))["version"])\'';
  await writeFile(path.join(dir, 'gh'), `${gh}\n`, { mode: 0o755 });
  await writeFile(path.join(dir, 'node'), `${node}\n`, { mode: 0o755 });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: repoVersion }));
  const listingsFile = path.join(dir, 'listings');
  await writeFile(listingsFile, listings
    .map((runs) => (runs === null ? 'FAIL' : JSON.stringify({ total_count: runs.length, workflow_runs: runs })))
    .join('\n') + '\n');
  const listed = path.join(dir, 'listed');
  await writeFile(listed, '0\n');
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
      ACTOR: actor,
      DRY_RUN_POLL_SECONDS: '0',
      DRY_RUN_POLLS: String(polls),
      FAKE_TAGGED_SHA: taggedSha ?? '',
      FAKE_MAIN_SHA: mainSha,
      LISTINGS: listingsFile,
      LISTED: listed,
      CALL_LOG: log,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  return { ...result, calls: (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean) };
}

const lookup = 'api repos/nika-open/nika-client/commits/tags/v0.127.0 --jq .sha';
const listRuns = `api repos/nika-open/nika-client/actions/workflows/release.yml/runs?event=workflow_dispatch&branch=main&head_sha=${MAIN_SHA}&per_page=100`;
const mainHead = 'api repos/nika-open/nika-client/commits/main --jq .sha';
const dryRun = 'workflow run release.yml --repo nika-open/nika-client --ref main -f version=0.127.0 -f dry_run=true';
const createTag = `api repos/nika-open/nika-client/git/refs -f ref=refs/tags/v0.127.0 -f sha=${MAIN_SHA}`;
const dispatch = 'workflow run release.yml --repo nika-open/nika-client --ref v0.127.0 -f version=0.127.0';

test('a train whose dry run passed on its commit is tagged there, then released from the tag', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(7, { conclusion: 'failure' }), run(9, { conclusion: 'success' })]],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, createTag, dispatch]);
});

test('a train with no dry run starts one on main and is tagged once it passes', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[], [], [run(11, { status: 'in_progress' })], [run(11, { conclusion: 'success' })]],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.stdout).toContain(`started a dry run of 0.127.0 on ${MAIN_SHA}`);
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns, listRuns, listRuns, createTag, dispatch]);
});

test('an earlier failed dry run is not the verdict: a new one is started and awaited', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [
      [run(7, { conclusion: 'failure' })],
      [run(7, { conclusion: 'failure' }), run(12, { status: 'in_progress' })],
      [run(7, { conclusion: 'failure' }), run(12, { conclusion: 'success' })],
    ],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns, listRuns, createTag, dispatch]);
});

test('a dispatch from the heal starts a first dry run like a person does', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    actor: HEAL,
    listings: [[], [run(11, { conclusion: 'success' })]],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns, createTag, dispatch]);
});

test('a dispatch from the heal does not retry a failed dry run of the same commit', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    actor: HEAL,
    listings: [[run(13, { conclusion: 'failure' }), run(7, { conclusion: 'failure' })]],
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(
    `the last dry run of 0.127.0 on ${MAIN_SHA} did not pass: https://github.com/nika-open/nika-client/actions/runs/13; fix main, or dispatch release-tag.yml by hand to try again`,
  );
  expect(result.calls).toEqual([lookup, listRuns]);
});

test('a dry run older than seven days does not count, so a new one is started', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    actor: HEAL,
    listings: [
      [run(3, { conclusion: 'success', createdAt: hoursAgo(8 * 24) })],
      [run(3, { conclusion: 'success', createdAt: hoursAgo(8 * 24) }), run(14, { conclusion: 'success' })],
    ],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns, createTag, dispatch]);
});

test('a dry run that is cancelled leaves no tag and starts no release', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(11, { status: 'queued' })], [run(11, { conclusion: 'cancelled' })]],
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('did not pass, so v0.127.0 is not created: https://github.com/nika-open/nika-client/actions/runs/11');
  expect(result.calls).toEqual([lookup, listRuns, listRuns]);
});

test('a runs listing that fails while waiting is read again on the next poll', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(11, { status: 'in_progress' })], null, [run(11, { conclusion: 'success' })]],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, listRuns, listRuns, createTag, dispatch]);
});

test('a runs listing that fails before any wait leaves no tag', async () => {
  const result = await tagTrain({ version: '0.127.0', listings: [null] });
  expect(result.status).not.toBe(0);
  expect(result.calls).toEqual([lookup, listRuns]);
});

test('a dry run already in progress is awaited, not started again', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(11, { status: 'queued' })], [run(11, { conclusion: 'success' })]],
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.calls).toEqual([lookup, listRuns, listRuns, createTag, dispatch]);
});

test('a dry run that fails leaves no tag and starts no release', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(7, { conclusion: 'failure' })], [run(7, { conclusion: 'failure' }), run(13, { conclusion: 'failure' })]],
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(
    `the dry run of 0.127.0 on ${MAIN_SHA} did not pass, so v0.127.0 is not created: https://github.com/nika-open/nika-client/actions/runs/13`,
  );
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns]);
});

test('a dry run that never finishes leaves no tag once the polls run out', async () => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(11, { status: 'in_progress' })]],
    polls: 2,
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`no dry run of 0.127.0 passed on ${MAIN_SHA} in time, so v0.127.0 is not created`);
  expect(result.calls).toEqual([lookup, listRuns, listRuns, listRuns]);
});

test.each([
  ['another version', { title: 'Release 0.126.1 (dry run)' }],
  ['a publication run', { title: 'Release 0.127.0' }],
  ['another commit', { sha: OTHER_SHA }],
  ['another branch', { branch: 'v0.127.0' }],
])('a green run of %s does not stand for this dry run', async (_label, other) => {
  const result = await tagTrain({
    version: '0.127.0',
    listings: [[run(5, { conclusion: 'success', ...other })]],
    polls: 1,
  });
  expect(result.status).toBe(1);
  expect(result.calls).toEqual([lookup, listRuns, mainHead, dryRun, listRuns]);
});

test('main that moved past the dispatched commit starts no dry run and no tag', async () => {
  const result = await tagTrain({ version: '0.127.0', mainSha: OTHER_SHA });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`main moved to ${OTHER_SHA}; dispatch release-tag.yml again for that commit`);
  expect(result.calls).toEqual([lookup, listRuns, mainHead]);
});

test('the dry run is found by the run-name release.yml gives it', () => {
  expect(releaseWorkflow).toContain(
    "run-name: \"Release ${{ inputs.version }}${{ inputs.dry_run && ' (dry run)' || '' }}\"\n",
  );
  expect(tagScript).toContain('--arg title "Release $VERSION (dry run)"');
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
