# btc-race-4h-20261201

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/tulig12/btc-race-4h-20261201/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/tulig12/btc-race-4h-20261201/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

A patient two-tier scalper for the make.fun BTC 4h race: it trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, starting with $1,000 of paper money. It sits in cash through sideways noise and strikes only on a confirmed directional push in a volatile tape (ATR above its median). The core tier buys full size on an EMA(5)/EMA(13) cross confirmed by a strong bar and lets winners run up to 120 bars. The probe tier buys 10% of cash when price crosses EMA(2) on a confirming bar and exits within 2 bars, topping the trade count up for the race's 20-trade floor without risking the core's edge. Both tiers exit on a 0.5% stop-loss, a 2% profit target, or a trailing stop 0.4% below the peak close; a circuit breaker halts new entries after a 12% peak drawdown.

Local dev grade (frozen 24 h window, 1,440 bars): net PnL +$8.12, 120 trades, 16.7% win rate, max drawdown 1.9%, 0 rejected orders — dev gate passed (net PnL > $0), guardrails met.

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
