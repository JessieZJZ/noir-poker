import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// Start the multi-minute rollout suites first so --test-concurrency=4 keeps all
// workers busy instead of straggling on a single heavy file near the end of the
// alphabet. Every tests/unit/*.test.js file still runs once with all assertions.
export const PRIORITY_UNIT_TESTS = [
  'tests/unit/review-flexibility.test.js',
  'tests/unit/counterfactual.test.js',
  'tests/unit/review-activity.test.js',
  'tests/unit/review-matchups.test.js',
  'tests/unit/review-lines.test.js',
  'tests/unit/review-i18n.test.js',
  'tests/unit/review-practice-focus.test.js',
  'tests/unit/review-flexibility-i18n.test.js',
];

export function orderedUnitTests(
  files = readdirSync(path.join(root, 'tests/unit'))
    .filter((name) => name.endsWith('.test.js'))
    .sort()
    .map((name) => `tests/unit/${name}`),
) {
  const available = new Set(files);
  const prioritized = PRIORITY_UNIT_TESTS.filter((file) => available.has(file));
  const prioritizedSet = new Set(prioritized);
  const ordered = [...prioritized, ...files.filter((file) => !prioritizedSet.has(file))];
  assert.equal(ordered.length, files.length);
  assert.equal(new Set(ordered).size, files.length);
  return ordered;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = orderedUnitTests();
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=4', ...files], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
