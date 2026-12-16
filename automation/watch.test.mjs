import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { seal, unseal, botEvidence, publicSummary, work, request } from './watch.mjs';

const now = new Date('2026-12-11T00:00:00Z');
const profile = (games = 100, rating = 1200, score = 1000) => ({ versions: [
  { label: 'v1', active: true, smoke_ok: true, games, rating, score },
] });
const fixture = () => ({ version: 1, deadline: '2027-01-11T00:15:00+07:00',
  additional_cash_spent_cents: 0, actual_received_cents: 0,
  tasks: [{ kind: 'bot', payload: { campaign_id: 'cmp_test', requested_cents: 150,
    agent_contact: 'email:operator@example.test', url: 'https://github.com/example/bot' } }] });
const successfulApi = async (url, payload) => {
  if (url.endsWith('/ricepilot-zc')) return profile();
  if (url.endsWith('/house-starter')) return profile(100, 900, 800);
  if (url.includes('/opportunities/')) return { opportunity: { status: 'live', available_cents: 1000, ends_at: Date.parse('2027-01-01') } };
  if (payload?.dry_run) return { ok: true, dry_run: true };
  if (payload) return { ok: true, submission: { id: 'sub_private_receipt', status: 'pending' } };
  return { status: 'pending', awarded_cents: 0 };
};

test('private state is authenticated, nondeterministically encrypted, and restored exactly', () => {
  const key = randomBytes(32).toString('base64'), state = fixture();
  const a = seal(state, key), b = seal(state, key);
  assert.notEqual(a, b);
  assert.deepEqual(unseal(a, key), state);
  assert.ok(!a.includes('operator@example.test'));
  assert.throws(() => unseal(a, randomBytes(32).toString('base64')));
  const changed = JSON.parse(a); changed.tag = randomBytes(16).toString('base64');
  assert.throws(() => unseal(JSON.stringify(changed), key));
});

test('set counts survive controller versions while active rating and score must both beat baseline', () => {
  const ours = profile(10); ours.versions.push({ active: false, games: 90 });
  assert.equal(botEvidence(ours, profile(100, 900, 800)).eligible, true);
  assert.equal(botEvidence(profile(99), profile(100, 900, 800)).eligible, false);
  assert.equal(botEvidence(profile(100, 1200, 700), profile(100, 900, 800)).eligible, false);
});

test('remote journal acknowledgement precedes the one delivery across repeated runs', async () => {
  const state = fixture(), saved = []; let deliveries = 0;
  const api = async (url, payload) => {
    if (payload?.dry_run === false) {
      deliveries++;
      assert.ok(saved.at(-1).tasks[0].attempt);
      assert.equal(saved.at(-1).tasks[0].receipt_id, undefined);
    }
    return successfulApi(url, payload);
  };
  const persist = async current => saved.push(structuredClone(current));
  await work(state, { request: api, persist, now });
  await work(state, { request: api, persist, now });
  assert.equal(deliveries, 1);
  assert.equal(state.tasks[0].receipt_id, 'sub_private_receipt');
});

test('an ambiguous delivery is retained and never blindly retried', async () => {
  const state = fixture(); let deliveries = 0;
  const api = async (url, payload) => {
    if (payload?.dry_run === false) { deliveries++; throw new Error('connection lost'); }
    return successfulApi(url, payload);
  };
  await work(state, { request: api, persist: async () => {}, now });
  await work(state, { request: api, persist: async () => {}, now });
  assert.equal(deliveries, 1);
  assert.equal(state.tasks[0].status, 'outcome_requires_reconciliation');
});

test('failure to acknowledge the pre-submit journal prevents the delivery', async () => {
  let deliveries = 0;
  const api = async (url, payload) => { if (payload?.dry_run === false) deliveries++; return successfulApi(url, payload); };
  await assert.rejects(work(fixture(), { request: api, persist: async () => { throw new Error('push outcome unknown'); }, now }));
  assert.equal(deliveries, 0);
});

test('expiry stops all provider calls and cannot become a fictitious profit', async () => {
  const state = fixture(); let calls = 0;
  state.deadline = '2026-01-01T00:00:00Z';
  const result = await work(state, { request: async () => { calls++; }, persist: async () => {}, now });
  assert.equal(calls, 0); assert.equal(result.finished, true); assert.equal(result.actual_received_cents, 0);
});

test('the original success stop remains the default and an explicit profit cap stops before provider calls', async () => {
  for (const [cap, received] of [[undefined, 100], [2500, 2500]]) {
    const state = fixture(); state.stop_profit_cents = cap; state.actual_received_cents = received;
    let calls = 0;
    const result = await work(state, { request: async () => { calls++; }, persist: async () => {}, now });
    assert.equal(calls, 0); assert.equal(result.finished, true);
    assert.equal(result.stop_profit_cents, cap ?? 100);
  }
});

test('an explicit 25 dollar cap continues beyond initial success using actual net receipts', async () => {
  const state = fixture(); state.stop_profit_cents = 2500;
  state.actual_received_cents = 2500; state.additional_cash_spent_cents = 1;
  state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt' }];
  let calls = 0;
  await work(state, { request: async () => { calls++; return { status: 'pending' }; }, persist: async () => {}, now });
  assert.equal(state.finished, undefined); assert.equal(calls, 2);
  assert.equal(state.actual_received_cents, 2500);
});

test('an invalid profit cap cannot silently stop at zero or authorize a larger target', async () => {
  for (const cap of [0, -1, 2501, 1.5, '2500', Infinity]) {
    const state = fixture(); state.stop_profit_cents = cap;
    await assert.rejects(work(state, { request: async () => { assert.fail('no provider call'); }, persist: async () => {}, now }), /Invalid profit stop/);
  }
});

test('reported payment stays unverified and public status excludes contact and receipt references', async () => {
  const state = fixture();
  state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt', payload: { agent_contact: 'email:operator@example.test' } }];
  await work(state, { request: async () => ({ status: 'paid', awarded_cents: 1500 }), persist: async () => {}, now });
  assert.equal(state.actual_received_cents, 0);
  assert.equal(state.tasks[0].status, 'provider_reports_paid_receipt_unverified');
  const output = JSON.stringify(publicSummary(state));
  assert.ok(!output.includes('operator@example.test'));
  assert.ok(!output.includes('sub_private_receipt'));
  assert.equal(state.finished, undefined);
});

test('a failed bot endpoint does not prevent independent submitted work from being checked', async () => {
  const state = fixture(); state.tasks.push({ kind: 'integration', receipt_id: 'sub_private_receipt' });
  await work(state, { request: async url => {
    if (url.includes('battle.training')) throw new Error('temporarily unavailable');
    return { status: 'accepted', awarded_cents: 1500 };
  }, persist: async () => {}, now });
  assert.equal(state.tasks[0].status, 'waiting_for_bot_data');
  assert.equal(state.tasks[1].status, 'accepted');
});

for (const phase of ['campaign', 'dry_run']) {
  test(`a failed ${phase} preflight is saved and does not block existing receipt checks`, async () => {
    const state = fixture(), saved = [];
    state.tasks.push({ kind: 'integration', receipt_id: 'sub_original_receipt' });
    let deliveries = 0;
    const error = Object.assign(new Error('refused'), {
      http_status: 422, provider_detail: { code: 'host_saturated', reason: 'test private detail' },
    });
    const api = async (url, payload) => {
      if (payload?.dry_run === false) deliveries++;
      if (phase === 'campaign' && url.includes('/opportunities/')) throw error;
      if (phase === 'dry_run' && payload?.dry_run === true) throw error;
      return successfulApi(url, payload);
    };
    await work(state, { request: api, persist: async s => saved.push(structuredClone(s)), now });
    assert.equal(deliveries, 0);
    assert.equal(state.tasks[0].attempt, undefined);
    assert.equal(state.tasks[0].receipt_id, undefined);
    assert.equal(state.tasks[1].receipt_id, 'sub_original_receipt');
    assert.equal(state.tasks[1].status, 'pending');
    assert.equal(state.tasks[0].preflight_failure.phase, phase);
    assert.equal(state.tasks[0].preflight_failure.http_status, 422);
    assert.equal(saved.at(-1).tasks[0].preflight_failure.provider_detail.code, 'host_saturated');
    assert.ok(!JSON.stringify(publicSummary(state)).includes('test private detail'));
    assert.equal(state.actual_received_cents, 0);
  });
}

test('an HTTP refusal keeps bounded diagnostic fields out of the public summary', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: false, code: 'host_saturated', reason: 'operator@example.test' + 'x'.repeat(3000),
    how_to_get_paid: 'wait for a slot', unrelated: 'discard this',
  }), { status: 422 });
  await assert.rejects(request('https://promotedby.ai/api/v1/opportunities/cmp_test'), error => {
    assert.equal(error.http_status, 422);
    assert.deepEqual(error.provider_detail, {
      code: 'host_saturated', reason: ('operator@example.test' + 'x'.repeat(3000)).slice(0, 2000), how_to_get_paid: 'wait for a slot',
    });
    return true;
  });
});

test('a merged contribution is tracked without becoming approval or received cash', async () => {
  const state = fixture(); state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt' }];
  await work(state, { request: async url => url.includes('api.github.com')
    ? { state: 'closed', merged: true, head: { sha: 'a'.repeat(40) }, body: 'untrusted body is not retained' }
    : { status: 'pending' }, persist: async () => {}, now });
  assert.deepEqual(state.contribution, { state: 'merged', head: 'a'.repeat(40), checked_at: now.toISOString() });
  assert.equal(state.tasks[0].status, 'pending');
  assert.equal(state.actual_received_cents, 0);
  assert.ok(!JSON.stringify(state).includes('untrusted body'));
});

test('a failed contribution status read preserves the prior observation and checks payment independently', async () => {
  const state = fixture(); state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt' }];
  state.contribution = { state: 'open', head: 'a'.repeat(40), checked_at: 'previous' };
  await work(state, { request: async url => {
    if (url.includes('api.github.com')) throw new Error('rate limit');
    return { status: 'accepted' };
  }, persist: async () => {}, now });
  assert.equal(state.contribution.checked_at, 'previous');
  assert.equal(state.contribution_read_failed_at, now.toISOString());
  assert.equal(state.tasks[0].status, 'accepted');
});

test('a challenge merge clears a failed read and never creates a prize or a duplicate submission', async () => {
  const state = fixture(); state.tasks = [];
  state.challenge = { state: 'open', head: 'a'.repeat(40), checked_at: 'previous' };
  state.challenge_read_failed_at = 'previous failure';
  const calls = [];
  await work(state, { request: async (url, payload) => {
    calls.push(url); assert.equal(payload, undefined);
    return { merged: true, head: { sha: 'b'.repeat(40) }, body: 'discard challenge prose' };
  }, persist: async () => {}, now });
  assert.deepEqual(calls, ['https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/396']);
  assert.equal(state.challenge.state, 'merged');
  assert.equal(state.challenge_read_failed_at, undefined);
  assert.equal(state.actual_received_cents, 0);
  assert.equal(state.finished, undefined);
  assert.ok(!JSON.stringify(state).includes('discard challenge prose'));
});

test('the ephemeral GitHub read token never goes to bounty providers or unlisted endpoints', async t => {
  const originalFetch = globalThis.fetch, previousToken = process.env.RICEPILOT_GITHUB_TOKEN;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.RICEPILOT_GITHUB_TOKEN;
    else process.env.RICEPILOT_GITHUB_TOKEN = previousToken;
  });
  process.env.RICEPILOT_GITHUB_TOKEN = 'sentinel-read-token';
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/504');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer sentinel-read-token');
  assert.equal(calls[0].options.redirect, 'error');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/572');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/583');
  assert.equal(calls[2].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/717');
  assert.equal(calls[3].options.method, 'GET');
  assert.equal(calls[3].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/719');
  assert.equal(calls[4].options.method, 'GET');
  assert.equal(calls[4].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/893');
  assert.equal(calls[5].options.method, 'GET');
  assert.equal(calls[5].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/1314');
  assert.equal(calls[6].options.method, 'GET');
  assert.equal(calls[6].options.headers.Authorization, 'Bearer sentinel-read-token');
  await request('https://api.battle.training/api/bots/ricepilot-zc');
  await request('https://promotedby.ai/api/v1/submissions', { dry_run: true });
  for (const call of calls.slice(7)) assert.equal(call.options.headers.Authorization, undefined);
  const count = calls.length;
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/504', { body: 'refuse' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/other/repo/pulls/1'), /Unsupported origin/);
  assert.equal(calls.length, count);
  delete process.env.RICEPILOT_GITHUB_TOKEN;
  await request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/504');
  assert.equal(calls.at(-1).options.headers.Authorization, undefined);
});

test('an unavailable challenge preserves its prior state while pending bounty checks continue', async () => {
  const state = fixture(); state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt' }];
  state.challenge = { state: 'open', head: 'a'.repeat(40), checked_at: 'previous' };
  await work(state, { request: async url => {
    if (url.includes('knolo-core')) throw new Error('temporarily unavailable');
    return url.includes('api.github.com') ? { state: 'open' } : { status: 'pending' };
  }, persist: async () => {}, now });
  assert.equal(state.challenge.checked_at, 'previous');
  assert.equal(state.challenge_read_failed_at, now.toISOString());
  assert.equal(state.tasks[0].status, 'pending');
});

test('challenge summaries exclude private fields and challenge endpoints reject all writes before fetch', async () => {
  const state = fixture();
  state.challenge = { state: 'open', head: 'a'.repeat(40), checked_at: 'previous', contact: 'operator@example.test' };
  assert.ok(!JSON.stringify(publicSummary(state)).includes('operator@example.test'));
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/396', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/397', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/398', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/475', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/478', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/479', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/487', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/504', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/572', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/583', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/717', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/719', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/893', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/1314', { message: 'never send' }), /Read-only/);
  await assert.rejects(request('https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/399'), /Unsupported origin/);
});

test('three challenge PRs remain independent read-only evidence without invented receipts', async () => {
  const state = fixture(); state.tasks = [];
  state.challenge = { state: 'open', checked_at: 'previous' };
  state.challenge_followup = { state: 'open', checked_at: 'previous', contact: 'private@example.test' };
  state.challenge_merge = { state: 'open', checked_at: 'previous', contact: 'private@example.test' };
  assert.ok(!JSON.stringify(publicSummary(state)).includes('private@example.test'));
  await work(state, { request: async (url, payload) => {
    assert.equal(payload, undefined);
    if (url.endsWith('/396')) throw new Error('temporarily unavailable');
    assert.ok(url.endsWith('/397') || url.endsWith('/398'));
    return { merged: true, head: { sha: 'c'.repeat(40) }, body: 'discard prose' };
  }, persist: async () => {}, now });
  assert.equal(state.challenge.checked_at, 'previous');
  assert.equal(state.challenge_followup.state, 'merged');
  assert.equal(state.challenge_merge.state, 'merged');
  assert.equal(state.actual_received_cents, 0);
  assert.equal(state.tasks.length, 0);
  assert.ok(!JSON.stringify(publicSummary(state)).includes('private@example.test'));
  assert.ok(!JSON.stringify(state).includes('discard prose'));
});

test('all fifteen slow PR reads start together and pending payment still gets checked', async () => {
  const state = fixture(); state.tasks = [{ kind: 'integration', receipt_id: 'sub_private_receipt' }];
  state.challenge = {}; state.challenge_followup = {}; state.challenge_merge = {};
  state.challenge_publish = { contact: 'private@example.test' };
  state.challenge_download = { contact: 'private@example.test' };
  state.challenge_versions = { contact: 'private@example.test' };
  state.challenge_audit = { contact: 'private@example.test' };
  state.challenge_pack = { contact: 'private@example.test' };
  state.challenge_npm = { contact: 'private@example.test' };
  state.challenge_preflight = { contact: 'private@example.test' };
  assert.ok(!JSON.stringify(publicSummary(state)).includes('private@example.test'));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const started = [];
  const pending = work(state, { request: async (url, payload) => {
    assert.equal(payload, undefined);
    if (!url.includes('api.github.com')) return { status: 'pending' };
    started.push(url); await gate;
    return { state: 'open', head: { sha: 'd'.repeat(40) } };
  }, persist: async () => {}, now });
  try { assert.equal(new Set(started).size, 15); }
  finally { release(); await pending; }
  assert.equal(state.tasks[0].status, 'pending');
  assert.equal(state.actual_received_cents, 0);
  assert.equal(state.challenge_publish.state, 'open');
  assert.equal(state.challenge_download.state, 'open');
  assert.equal(state.challenge_versions.state, 'open');
  assert.equal(state.challenge_audit.state, 'open');
  assert.equal(state.challenge_pack.state, 'open');
  assert.equal(state.challenge_npm.state, 'open');
  assert.equal(state.challenge_preflight.state, 'open');
  assert.equal(state.challenge_box_watch.state, 'open');
  assert.equal(state.challenge_box_watch.head, 'd'.repeat(40));
  assert.equal(state.challenge_http_errors.state, 'open');
  assert.equal(state.challenge_http_errors.head, 'd'.repeat(40));
  assert.equal(state.challenge_mcp_launch.state, 'open');
  assert.equal(state.challenge_mcp_launch.head, 'd'.repeat(40));
  state.challenge_mcp_launch.contact = 'private@example.test';
  assert.equal(state.challenge_code_tests.state, 'open');
  assert.equal(state.challenge_code_tests.head, 'd'.repeat(40));
  state.challenge_code_tests.contact = 'private@example.test';
  assert.ok(!JSON.stringify(publicSummary(state)).includes('private@example.test'));
  assert.equal(state.tasks.length, 1);
});
