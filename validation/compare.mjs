// Reproduce the v2 local panel. Download the official SDK and starter into sdk/.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const hash = value => createHash('sha256').update(value).digest('hex');
const expected = JSON.parse(read('./v2-local-results.json'));
const baseline = read('./controller-v1.js'), candidate = read('./controller-v2.js');
assert.equal(hash(baseline), expected.baseline_sha256);
assert.equal(hash(candidate), expected.candidate_sha256);
assert.equal(hash(read('../sdk/arena-sim.mjs')), expected.sdk_sha256, 'SDK changed; use the recorded version');
const { runMatch, makeHouseBot } = await import('../sdk/arena-sim.mjs');
const starter = read('../sdk/starter-controller.js');
assert.equal(hash(starter), expected.starter_sha256, 'Starter changed; use the recorded version');
const rules = JSON.parse(read('./rules-s3.0.1.json'));
const draft = "['apc', 'apc', 'apc', 'apc']";
const tanks = baseline.replace(draft, "['mbt', 'mbt', 'mbt']");
const mixed = baseline.replace(draft, "['mbt', 'apc', 'apc', 'scout']");
const total = () => ({ wins: 0, losses: 0, draws: 0, eliminated: 0 });
const actual = { baseline: total(), candidate: total(), opponents: {}, exceptions: 0 };
function load(source) {
  delete globalThis.controller;
  new Function(source)();
  const c = globalThis.controller, tick = c.tick.bind(c);
  c.tick = observation => { try { return tick(observation); } catch (error) { actual.exceptions++; throw error; } };
  return c;
}
for (const opponent of Object.keys(expected.opponents)) {
  const row = { baseline: 0, candidate: 0 };
  for (let n = 0; n < expected.seed_count; n++) for (const side of [0, 1]) {
    const seed = (expected.base_seed + Math.imul(n, 2654435761)) >>> 0;
    for (const [label, source] of [['baseline', baseline], ['candidate', candidate]]) {
      let enemy;
      if (opponent === 'starter') enemy = load(starter);
      else if (opponent === 'flow-tanks') enemy = load(tanks);
      else if (opponent === 'mixed-flow') enemy = load(mixed);
      else if (opponent === 'baseline-flow') enemy = load(baseline);
      else {
        enemy = makeHouseBot({ style: opponent.startsWith('hunter-') ? 'hunter' : opponent });
        if (opponent === 'hunter-tanks') enemy.draft = () => ['mbt', 'mbt', 'mbt'];
        if (opponent === 'hunter-air') enemy.draft = () => ['drone', 'drone', 'missile', 'missile'];
        if (opponent === 'hunter-mixed-air') enemy.draft = () => ['drone', 'mbt', 'missile', 'scout'];
      }
      const ours = load(source);
      const { final } = runMatch(seed, side ? enemy : ours, side ? ours : enemy, { rules });
      const value = final.winner == null ? 0.5 : final.winner === side ? 1 : 0;
      actual[label][value === 1 ? 'wins' : value === 0 ? 'losses' : 'draws']++;
      if (value === 0 && final.reason === 'eliminated') actual[label].eliminated++;
      row[label] += value;
    }
  }
  for (const label of ['baseline', 'candidate']) assert.equal(row[label], expected.opponents[opponent][label], opponent);
  actual.opponents[opponent] = row;
  console.log(JSON.stringify({ opponent, ...row }));
}
assert.equal(actual.exceptions, 0);
assert.deepEqual(actual.baseline, expected.baseline);
assert.deepEqual(actual.candidate, expected.candidate);
console.log(JSON.stringify({ reproduced: true, ...actual }));
