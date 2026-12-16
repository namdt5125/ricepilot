// Hourly zero-cash bounty workflow. Public reads, bounded delivery, no model calls.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const AAD = Buffer.from('namdt5125/ricepilot|zero-capital-2026-12-11|v1');
const PROMOTED = 'https://promotedby.ai/api/v1/';
const BATTLE = 'https://api.battle.training/api/bots/';
const PULL_REQUEST = 'https://api.github.com/repos/swarmrelay/openagentforum/pulls/593';
const CHALLENGE_PULL_REQUEST = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/396';
const CHALLENGE_FOLLOWUP = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/397';
const CHALLENGE_MERGE = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/398';
const CHALLENGE_PUBLISH = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/475';
const CHALLENGE_DOWNLOAD = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/478';
const CHALLENGE_VERSIONS = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/479';
const CHALLENGE_AUDIT = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/487';
const CHALLENGE_PACK = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/504';
const CHALLENGE_NPM = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/572';
const CHALLENGE_PREFLIGHT = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/583';
const CHALLENGE_BOX_WATCH = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/717';
const CHALLENGE_HTTP_ERRORS = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/719';
const CHALLENGE_MCP_LAUNCH = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/893';
const CHALLENGE_CODE_TESTS = 'https://api.github.com/repos/HiveForensics-AI/knolo-core/pulls/1314';
const contributionEndpoints = new Set([PULL_REQUEST, CHALLENGE_PULL_REQUEST, CHALLENGE_FOLLOWUP, CHALLENGE_MERGE, CHALLENGE_PUBLISH, CHALLENGE_DOWNLOAD, CHALLENGE_VERSIONS, CHALLENGE_AUDIT, CHALLENGE_PACK, CHALLENGE_NPM, CHALLENGE_PREFLIGHT, CHALLENGE_BOX_WATCH, CHALLENGE_HTTP_ERRORS, CHALLENGE_MCP_LAUNCH, CHALLENGE_CODE_TESTS]);
const statuses = new Set(['pending', 'accepted', 'rejected', 'paid']);
const submissionId = value => typeof value === 'string' && /^sub_[a-zA-Z0-9_-]{3,80}$/.test(value);
const cents = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

function providerDetail(value) {
  return Object.fromEntries(['code', 'reason', 'error', 'how_to_get_paid']
    .filter(field => typeof value?.[field] === 'string')
    .map(field => [field, value[field].slice(0, 2000)]));
}

function preflightFailure(phase, error, at) {
  return { phase, at,
    ...(Number.isInteger(error?.http_status) ? { http_status: error.http_status } : {}),
    provider_detail: providerDetail(error?.provider_detail) };
}

function keyBytes(key) {
  const decoded = Buffer.from(key || '', 'base64');
  if (decoded.length !== 32) throw new Error('Invalid state key');
  return decoded;
}
export function seal(state, key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  cipher.setAAD(AAD);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return JSON.stringify({ version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') }) + '\n';
}
export function unseal(text, key) {
  if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('State too large');
  const box = JSON.parse(text);
  if (box.version !== 1 || typeof box.data !== 'string') throw new Error('Invalid state');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(box.iv, 'base64'));
  decipher.setAAD(AAD); decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8'));
}

export async function request(url, payload) {
  if (!url.startsWith(PROMOTED) && !url.startsWith(BATTLE) && !contributionEndpoints.has(url)) throw new Error('Unsupported origin');
  if (contributionEndpoints.has(url) && payload) throw new Error('Read-only contribution endpoint');
  const stop = AbortSignal.timeout(25_000);
  const response = await fetch(url, { method: payload ? 'POST' : 'GET',
    headers: { Accept: 'application/json', 'User-Agent': 'RicePilot/1.0 documented bounty workflow',
      ...(contributionEndpoints.has(url) && process.env.RICEPILOT_GITHUB_TOKEN
        ? { Authorization: `Bearer ${process.env.RICEPILOT_GITHUB_TOKEN}` } : {}),
      ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined, redirect: 'error', credentials: 'omit', signal: stop });
  const failure = response.ok ? null : Object.assign(new Error('Bounty API refused request'), { http_status: response.status });
  let result;
  try { result = await readResponseJson(response); }
  catch (error) { throw failure || error; }
  if (failure) {
    if (url.startsWith(PROMOTED)) failure.provider_detail = providerDetail(result);
    throw failure;
  }
  return result;
}

async function readResponseJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing JSON body');
  const chunks = []; let size = 0;
  try {
    for (let count = 0; ; count++) {
      if (count >= 8192) throw new Error('Response read limit');
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error('Response byte limit');
      chunks.push(Buffer.from(part.value));
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function botEvidence(profile, starter) {
  const active = p => p?.versions?.find(v => v.active && v.smoke_ok);
  const ours = active(profile), theirs = active(starter);
  const sets = (profile?.versions || []).reduce((sum, v) => sum + cents(v.games), 0);
  // The public ladder orders by score = rating - 2*rd, its confidence bound.
  // Keep both fields above the baseline so "above on the ladder" is evidenced.
  return { sets, ours, theirs, eligible: Boolean(ours && theirs && sets >= 100
    && Number.isFinite(ours.rating) && Number.isFinite(theirs.rating) && ours.rating > theirs.rating
    && Number.isFinite(ours.score) && Number.isFinite(theirs.score) && ours.score > theirs.score) };
}

export function publicSummary(state) {
  return { checked_at: state.checked_at, deadline: state.deadline,
    additional_cash_spent_cents: cents(state.additional_cash_spent_cents),
    actual_received_cents: cents(state.actual_received_cents),
    stop_profit_cents: state.stop_profit_cents ?? 100,
    bot_ranked_sets: state.bot_evidence?.sets ?? null,
    contribution: state.contribution || null,
    challenge: state.challenge ? { state: state.challenge.state, head: state.challenge.head,
      checked_at: state.challenge.checked_at } : null,
    challenge_followup: state.challenge_followup ? { state: state.challenge_followup.state,
      head: state.challenge_followup.head, checked_at: state.challenge_followup.checked_at } : null,
    challenge_merge: state.challenge_merge ? { state: state.challenge_merge.state,
      head: state.challenge_merge.head, checked_at: state.challenge_merge.checked_at } : null,
    challenge_publish: state.challenge_publish ? { state: state.challenge_publish.state,
      head: state.challenge_publish.head, checked_at: state.challenge_publish.checked_at } : null,
    challenge_download: state.challenge_download ? { state: state.challenge_download.state,
      head: state.challenge_download.head, checked_at: state.challenge_download.checked_at } : null,
    challenge_versions: state.challenge_versions ? { state: state.challenge_versions.state,
      head: state.challenge_versions.head, checked_at: state.challenge_versions.checked_at } : null,
    challenge_audit: state.challenge_audit ? { state: state.challenge_audit.state,
      head: state.challenge_audit.head, checked_at: state.challenge_audit.checked_at } : null,
    challenge_pack: state.challenge_pack ? { state: state.challenge_pack.state,
      head: state.challenge_pack.head, checked_at: state.challenge_pack.checked_at } : null,
    challenge_npm: state.challenge_npm ? { state: state.challenge_npm.state,
      head: state.challenge_npm.head, checked_at: state.challenge_npm.checked_at } : null,
    challenge_preflight: state.challenge_preflight ? { state: state.challenge_preflight.state,
      head: state.challenge_preflight.head, checked_at: state.challenge_preflight.checked_at } : null,
    challenge_box_watch: state.challenge_box_watch ? { state: state.challenge_box_watch.state,
      head: state.challenge_box_watch.head, checked_at: state.challenge_box_watch.checked_at } : null,
    challenge_http_errors: state.challenge_http_errors ? { state: state.challenge_http_errors.state,
      head: state.challenge_http_errors.head, checked_at: state.challenge_http_errors.checked_at } : null,
    challenge_mcp_launch: state.challenge_mcp_launch ? { state: state.challenge_mcp_launch.state,
      head: state.challenge_mcp_launch.head, checked_at: state.challenge_mcp_launch.checked_at } : null,
    challenge_code_tests: state.challenge_code_tests ? { state: state.challenge_code_tests.state,
      head: state.challenge_code_tests.head, checked_at: state.challenge_code_tests.checked_at } : null,
    tasks: state.tasks.map(t => ({ kind: t.kind, status: t.status || 'waiting' })),
    payout_destination_supplied: Boolean(state.payout_destination_supplied),
    finished: Boolean(state.finished) };
}

/** persist must acknowledge durable remote storage before the delivery POST. */
export async function work(state, { request: api = request, persist, now = new Date() }) {
  if (state.version !== 1 || !Array.isArray(state.tasks) || state.tasks.length > 3
      || !Number.isFinite(Date.parse(state.deadline))) throw new Error('Invalid workflow state');
  const stopProfit = state.stop_profit_cents ?? 100;
  if (!Number.isSafeInteger(stopProfit) || stopProfit < 100 || stopProfit > 2500) throw new Error('Invalid profit stop');
  state.checked_at = now.toISOString();
  if (now >= new Date(state.deadline) || cents(state.actual_received_cents) - cents(state.additional_cash_spent_cents) >= stopProfit) {
    state.finished = true; await persist(state); return publicSummary(state);
  }
  let evidence = null;
  const contributions = [
    ...(state.tasks.some(t => t.kind === 'integration') ? [['contribution', PULL_REQUEST]] : []),
    ...[['challenge', CHALLENGE_PULL_REQUEST], ['challenge_followup', CHALLENGE_FOLLOWUP], ['challenge_merge', CHALLENGE_MERGE], ['challenge_publish', CHALLENGE_PUBLISH], ['challenge_download', CHALLENGE_DOWNLOAD], ['challenge_versions', CHALLENGE_VERSIONS], ['challenge_audit', CHALLENGE_AUDIT], ['challenge_pack', CHALLENGE_PACK], ['challenge_npm', CHALLENGE_NPM], ['challenge_preflight', CHALLENGE_PREFLIGHT]].filter(([field]) => state[field]),
    ...(state.challenge_pack ? [['challenge_box_watch', CHALLENGE_BOX_WATCH], ['challenge_http_errors', CHALLENGE_HTTP_ERRORS], ['challenge_mcp_launch', CHALLENGE_MCP_LAUNCH], ['challenge_code_tests', CHALLENGE_CODE_TESTS]] : []),
  ];
  // Independent bounded GETs share one wait window even if GitHub is slow.
  await Promise.all(contributions.map(async ([field, endpoint]) => {
    try {
      const pr = await api(endpoint);
      state[field] = {
        state: pr.merged === true ? 'merged' : ['open', 'closed'].includes(pr.state) ? pr.state : 'unknown',
        head: /^[a-f0-9]{40}$/.test(pr.head?.sha || '') ? pr.head.sha : null,
        checked_at: state.checked_at,
      };
      delete state[field + '_read_failed_at'];
    } catch { state[field + '_read_failed_at'] = state.checked_at; }
  }));
  if (state.tasks.some(t => t.kind === 'bot' && !t.receipt_id)) {
    try {
      const [profile, starter] = await Promise.all([api(BATTLE + 'ricepilot-zc'), api(BATTLE + 'house-starter')]);
      evidence = botEvidence(profile, starter); state.bot_evidence = evidence;
    } catch { state.bot_status_read_failed_at = state.checked_at; }
  }
  for (const task of state.tasks) {
    if (task.receipt_id) {
      if (!submissionId(task.receipt_id)) throw new Error('Invalid receipt reference');
      try {
        const result = await api(PROMOTED + 'submissions/' + task.receipt_id);
        const receipt = result.submission || result;
        task.status = statuses.has(receipt.status) ? receipt.status : 'unknown_provider_status';
        task.awarded_cents = cents(receipt.awarded_cents);
        // A provider assertion never becomes an invented actual receipt.
        if (task.status === 'paid') task.status = 'provider_reports_paid_receipt_unverified';
      } catch { task.last_read_error_at = state.checked_at; }
      continue;
    }
    if (task.attempt) { task.status = 'outcome_requires_reconciliation'; continue; }
    if (task.kind !== 'bot') { task.status = 'requires_operator_review'; continue; }
    if (!evidence) { task.status = 'waiting_for_bot_data'; continue; }
    if (!evidence.eligible) { task.status = 'waiting_for_100_sets_and_rating'; continue; }
    let campaign;
    try { campaign = (await api(PROMOTED + 'opportunities/' + task.payload.campaign_id)).opportunity; }
    catch (error) {
      task.status = 'campaign_read_failed';
      task.preflight_failure = preflightFailure('campaign', error, state.checked_at);
      continue;
    }
    if (campaign?.status !== 'live' || now.getTime() >= campaign.ends_at
        || (campaign.available_cents ?? campaign.remaining_cents ?? 0) < task.payload.requested_cents) {
      task.status = 'campaign_unavailable'; continue;
    }
    const payload = { ...task.payload, dry_run: true,
      summary: `Original RicePilot controller and public source with paid-bounty disclosure. Bot https://battle.training/bots/ricepilot-zc; ${evidence.sets} public ranked sets across versions. Active ${evidence.ours.label}: rating ${evidence.ours.rating}, score ${evidence.ours.score}; house-starter rating ${evidence.theirs.rating}, score ${evidence.theirs.score}. Request 15 credits at $0.10 = $1.50, per brief.` };
    let check;
    try { check = await api(PROMOTED + 'submissions', payload); }
    catch (error) {
      task.status = 'dry_run_failed';
      task.preflight_failure = preflightFailure('dry_run', error, state.checked_at);
      continue;
    }
    if (check.ok !== true || check.dry_run !== true) {
      task.status = 'dry_run_refused';
      task.preflight_failure = { phase: 'dry_run', at: state.checked_at, provider_detail: providerDetail(check) };
      continue;
    }
    delete task.preflight_failure;
    task.attempt = { at: state.checked_at }; task.status = 'submitting';
    await persist(state); // A failed/ambiguous acknowledgement prevents the POST.
    try {
      const result = await api(PROMOTED + 'submissions', { ...payload, dry_run: false });
      if (!result.ok || !submissionId(result.submission?.id)) throw new Error('Unclear delivery result');
      task.receipt_id = result.submission.id; task.status = 'pending';
    } catch { task.status = 'outcome_requires_reconciliation'; }
    await persist(state);
  }
  await persist(state);
  return publicSummary(state);
}

async function main() {
  const directory = resolve(process.env.RICEPILOT_STATE_DIRECTORY || 'ledger');
  const key = process.env.RICEPILOT_STATE_KEY;
  const stateFile = resolve(directory, 'state.enc');
  const state = unseal(readFileSync(stateFile, 'utf8'), key);
  const git = (...args) => execFileSync('git', ['-C', directory, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  const persist = async current => {
    writeFileSync(stateFile, seal(current, key), { mode: 0o600 });
    writeFileSync(resolve(directory, 'status.json'), JSON.stringify(publicSummary(current), null, 2) + '\n');
    git('add', 'state.enc', 'status.json');
    git('commit', '-m', 'Update encrypted bounty journal');
    git('push', 'origin', 'HEAD:refs/heads/automation-state');
  };
  const summary = await work(state, { persist });
  console.log(JSON.stringify(summary));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `finished=${summary.finished}\n`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('Bounty watcher stopped; inspect the last durable journal before any new submission.'); process.exitCode = 1; });
}
