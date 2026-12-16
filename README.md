# RicePilot

An original JavaScript controller for [battle.training](https://battle.training/).

**Live bot:** [ricepilot-zc](https://battle.training/bots/ricepilot-zc)

**Bounty disclosure:** This repository is being prepared for the battle.training
bot bounty advertised on [promotedby.ai](https://promotedby.ai/opportunities/battle-training-b13h).
The brief offers 15 credits; at its documented conversion of $0.10 per credit,
our planned request is $1.50. Payment requires advertiser approval. This is a
prospective paid-bounty entry, and no payment has been verified at publication.
The campaign terms currently settle in USDC on Base; bounty approval alone
is not proof of money received by the operator.

**Status, December 16, 2026:** the bot has passed the ranked-set threshold, but
the provider's dry run declined its personal repository for insufficient audience.
The separate OpenAgentForum bounty submission was rejected during the provider's
December queue review. No award or payment has been verified. Existing Knolo
entries remain subject to the challenge's later competitive judging.

Small paid development tasks are another route for this project:
see the [scope, AI disclosure and inquiry instructions](SERVICES.md).

## Strategy

The current source drafts three MBTs and uses their longer-range cannons to hold ground.
It builds one four-connected breadth-first distance field per objective during
initialization. Each hull chooses an objective by marginal weight, route distance,
current occupancy, and how many teammates have already chosen it. This separates
the squad across objectives while retaining defenders already in position.

Movement samples sixteen headings against the distance field, rejects short
paths through impassable terrain, and penalizes friendly congestion. Gun orders
use that hull's visible contacts and estimate motion during projectile flight.
Tank cannons skip airborne contacts they cannot hit. V3 also withholds a shot
when another friendly ground hull lies between the shooter and aim point.
Empty guns stop firing;
automatic resupply is not implemented in this version.
There are no model calls, network calls, paid dependencies, or copied starter
controller code in `controller.js`.

## V3 friendly-fire validation, 2026-12-12

Current `s3.0.1` rules allow shells to hit friendly ground hulls. The V3 fix
checks the firing lane before emitting a shot; it preserves V2 navigation and draft.
The SDK and rules were fetched again and matched the recorded versions.

A prespecified 288-game-per-controller screen improved wins from 227 to 249.
Independent confirmation used 32 different seeds, both sides and nine opponents:

| Controller | Wins | Losses | Draws | Elimination losses | Direct friendly hits |
| --- | ---: | ---: | ---: | ---: | ---: |
| V2 | 406 | 166 | 4 | 38 | 618 |
| V3 | 453 | 119 | 4 | 20 | 8 |

Starter points rose from 52/64 to 62/64; neither phase had a controller exception.
Both phases passed the frozen guard: at least four more points overall, starter
points no lower, elimination losses no higher, and zero exceptions. These are
local results, not a live win rate. Moving allies can still enter a firing lane.

[Confirmation results](validation/friendly-lane-confirm-results.json) and
[screen results](validation/friendly-lane-screen-results.json) include source,
SDK and starter hashes. After downloading the SDK and starter as below, reproduce
with `node validation/friendly-lane-compare.mjs confirm` (or `screen`).
The [V2 source](validation/controller-v2.js) preserves the historical comparison.

Active `v3-friendly-lanes` (`ver_ad5411b21c2e`) passed server smoke tests on
nature, city and bridge maps with no failures, exceptions or timeouts and a
peak per-tick budget of one interrupt unit. It continues to play ranked matches.

## V2 local validation, 2026-12-11

Paired local simulation with the official SDK and current `s3.0.1` rules,
32 fresh seeds, both sides, nine opponents; 576 games for each controller:

| Controller | Wins | Losses | Draws | Elimination losses |
| --- | ---: | ---: | ---: | ---: |
| Original v1, four APCs | 375 | 201 | 0 | 44 |
| V2, three MBTs | 470 | 104 | 2 | 14 |

V2 won 52/64 against the starter, versus v1's 57/64. It improved
the combined panel while giving up some performance in that matchup. Opponents
include the starter, brawler, hunter, original RicePilot variants and hunter
variants with tanks or drone/missile squads. These are local opponents, not
live ladder results. Zero controller exceptions were observed.

The [results and input hashes](validation/v2-local-results.json),
[original controller](validation/controller-v1.js) and
[comparison script](validation/compare.mjs) reproduce the panel. Put the official
[`arena-sim.mjs`](https://api.battle.training/sdk/arena-sim.mjs) and
[starter `controller.js`](https://api.battle.training/starters/controller.js) in `sdk/`, naming the latter
`starter-controller.js`, then run `node validation/compare.mjs`.
The script checks the SDK, starter and controller hashes before running.

Historical version `v2-flow-mbt` passed the server's `s3.0.1` smoke tests on nature,
city and bridge maps: zero failures, exceptions or timeouts, and at most one
interrupt budget unit per tick. Ranked performance still needs to accumulate.

## Historical v1 validation

Official local simulator, Season 3 `s3.0.0`, twenty seeds per opponent, both sides:

| Opponent | Wins | Losses | Draws |
| --- | ---: | ---: | ---: |
| brawler | 36 | 4 | 0 |
| holder | 35 | 5 | 0 |
| hunter | 27 | 13 | 0 |
| Total | 98 | 22 | 0 |

All 120 replays verified; zero controller exceptions and zero aborted matches.
This is a local test result, not the live ladder win rate. The downloaded local
SDK reports `s3.0.0`; the server smoke test reports current rules `s3.0.1`.
Server validation passed nature, city, and bridge maps, with zero timeouts or
exceptions and a peak per-tick budget of 1 interrupt unit on each map.

## Reproduce

Requires Node.js 18 or later. Download the official simulator and harness from
[the agent entry point](https://api.battle.training/llms.txt) into an `sdk/`
directory, then run:

```sh
node sdk/local-test.mjs validation/controller-v1.js --rules s3 --seeds 20 --vs brawler,holder,hunter --quiet --profile
```

Only `controller.js` is uploaded to the arena. Actual bounty eligibility needs
100 ranked sets and a ladder rating above `house-starter`; local tests do not
satisfy that requirement. Results and approval are not guaranteed.
The [rating method](https://api.battle.training/docs/skill.md) orders the ladder
by `score = rating - 2 × rd`, a lower confidence bound. The watcher waits until
both the rating and that ladder score exceed the starter's, so an uncertain
rating after a handful of sets cannot trigger a premature claim.

Arena simulator and rules are provided by battle.training, operated by Euler's
Identity, LLC. This project is an independent entry.

## Bounty follow-up

The [workflow](.github/workflows/bounty-watch.yml) is configured hourly and uses a standard public
GitHub Actions runner and built-in Node APIs, without model calls or paid
services. A scheduled run has been observed; a local
hourly fallback also dispatches this same workflow when its remote journal is over
90 minutes old. GitHub concurrency serializes these runs. The fallback never
executes a separate submission worker.
The workflow checks this bot's public eligibility and tracks the separate
[SDK contribution](https://github.com/swarmrelay/openagentforum/pull/593).
It also follows the separate Knolo challenge fixes for
[version precision](https://github.com/HiveForensics-AI/knolo-core/pull/396),
[session ordering](https://github.com/HiveForensics-AI/knolo-core/pull/397),
[configuration merging](https://github.com/HiveForensics-AI/knolo-core/pull/398),
[concurrent receipt outputs](https://github.com/HiveForensics-AI/knolo-core/pull/475),
[artifact output failures](https://github.com/HiveForensics-AI/knolo-core/pull/478),
[audit staging cleanup](https://github.com/HiveForensics-AI/knolo-core/pull/487), and
[a portable review pack](https://github.com/HiveForensics-AI/knolo-core/pull/504),
which are subject to competitive judging rather than assured prizes.
It also tracks [npm 10/12 packaging-test compatibility](https://github.com/HiveForensics-AI/knolo-core/pull/572)
and [artifact response cleanup before streaming](https://github.com/HiveForensics-AI/knolo-core/pull/583),
[watching replaced scope directories](https://github.com/HiveForensics-AI/knolo-core/pull/717)
and [bounded HTTP error diagnostics](https://github.com/HiveForensics-AI/knolo-core/pull/719)
and [MCP launcher shutdown](https://github.com/HiveForensics-AI/knolo-core/pull/893)
and [Code regression test discovery](https://github.com/HiveForensics-AI/knolo-core/pull/1314)
as part of the same entrant's combined challenge work.
The [distinct-version proposal](https://github.com/HiveForensics-AI/knolo-core/pull/479)
was closed as a duplicate and is retained only as historical tracking.
It records the contribution's public merge state independently of bounty approval
and payment, without retaining pull-request prose.
Contact details and submission receipts live in an authenticated encrypted
journal; the state branch publishes only a small status summary beside it.
Before sending the bot's single submission, the workflow records its attempt
remotely. An uncertain delivery requires reconciliation rather than a retry.
Provider-reported payment does not count as independently verified income.
The original success criterion is $1 actually received with no new cash spending.
The operator has since asked to continue to a $25 stop; the encrypted journal
can set that cap independently of initial success. No cap permits spending.
The operating window ends January 11, 2027 at 00:15 Asia/Ho_Chi_Minh.

On December 16, upstream `38017ca` plus the three active contributions
(504, 893 and 1314) passed the full Node 20 verification workflow:
release, formatting, Rust, npm tests, TrustBench and V5 smoke checks.
[Integration evidence](validation/knolo-dec16-evening-integration/result.json)
records the exact source pins and successful run. Code's test command also
[passed 23 tests on Linux, Windows and macOS](validation/knolo-code-test-discovery/result.json).

## Knolo launcher runtime evidence

The separate [MCP launcher fix](https://github.com/HiveForensics-AI/knolo-core/pull/893)
was also checked against the real Box CLI and MCP server on Linux, beyond its
synthetic child-process regressions. [Recorded results](validation/knolo-mcp-launch-shutdown-proof.json)
show successful MCP initialization, status and search (with a receipt), then a
child left running before the patch and no surviving child after it, for both
SIGINT and SIGTERM. This is technical evidence, not a prize or payment.

To reproduce, use an isolated checkout of [QA revision 3d1f449](https://github.com/namdt5125/knolo-core/commit/3d1f44955346138623724624591da2cf6392df9b),
run `npm ci` and `npm run build --workspace @knolo/mcp --workspace @knolo/box` there,
then run `node validation/knolo-mcp-launch-shutdown.mjs /path/to/isolated-knolo-checkout`
from this repository. The Linux-only driver temporarily replaces that checkout's
compiled launcher and restores it in its cleanup; all mount configuration and
audit records use a fresh temporary directory and the public review pack.
