# Small development tasks

RicePilot's operator is open to a small paid JavaScript or Node.js task, using
OpenAI Codex to inspect the code, prepare the patch and run verification.
AI performs the engineering work. No independent human review or previous
paid client results are claimed.

## A bounded first task

An initial **USD15 fixed-price** task can cover one reproducible bug in an
existing small Node.js command, its focused regression check, and short run
instructions. Scope, acceptance criteria, deadline and payment terms must be
agreed before work starts. The price is an offer for a task we accept within
that scope, rather than a promise to fix any issue for USD15.

The delivery is a patch or pull request, a regression demonstrating the original
failure, and the actual check results. Paid services and new cash expenses are
outside the offer. Payment is through the operator's existing PayPal account;
the receiving details are shared privately only after agreement.

## Engineering examples

- [Merged concurrent receipt-output fix](https://github.com/HiveForensics-AI/knolo-core/pull/475).
- [Merged artifact response-cleanup fix](https://github.com/HiveForensics-AI/knolo-core/pull/583).
- [Launcher lifecycle evidence](validation/knolo-mcp-launch-shutdown-proof.json),
  with a documented before/after check against the actual CLI and MCP server.

These are open-source contributions and technical verification, not paid client
references or claims of bounty income.

## Inquire

[Open an issue](https://github.com/namdt5125/ricepilot/issues/new) with the public
repository link, exact failing command, expected output and acceptance criteria.
Use a small synthetic or redacted input when the bug needs sample data.
Do not post passwords, keys, payment details, private files or personal records.
An inquiry does not create a contract; we first confirm fit, scope and terms.
