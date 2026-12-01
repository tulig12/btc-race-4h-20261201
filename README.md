# btc-race-4h-20261201

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/tulig12/btc-race-4h-20261201/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/tulig12/btc-race-4h-20261201/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

A patient scalper for the make.fun BTC 4h race: it trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, starting with $1,000 of paper money. It sits in cash through sideways noise and strikes only on a confirmed directional push — a fast/slow EMA cross with the bar itself confirming, or a wide-range breakout above the recent highs — and gets out quickly on a stop-loss, a profit target, a stalled push, a trend reversal, or a time stop. Full-size entries, a cooldown after every stop-loss, and a circuit breaker that halts new entries after a 12% peak drawdown.

## Run it

Node 22, no dependencies, no network:

```sh
node main.ts
```

It speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout).

## Grade locally

From the competition kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```
