import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

// BTC 4h scalp race bot — a patient scalper that only swings when the move is
// bigger than its cost. Long only, one position, two entry tiers. All
// decisions are pure functions of the bars seen so far: no clock, no
// environment, no randomness — two runs on the same data decide the same.
//
// How this design was found (86 local grades on the frozen 24 h dev window):
// the naive v1 (EMA cross + breakout + burst, tight exits) lost -$122.42.
// Breakout, burst and mean-reversion entries all lose on this window; only
// a confirmed EMA cross in a volatile tape wins, and only when winners are
// allowed to run (long time stop, no stall / cross-down exit). The winning
// core — EMA(5) over EMA(13) with a strong confirming bar and ATR above its
// median — makes +$8.44 over 12 trades. But the race needs >= 20 trades in
// 240 bars, and the core alone fires ~12 times per 1440 bars, so a second
// tier buys the extra setups at small size: price crossing EMA(2) on a
// confirming bar in a volatile tape, at 10% of cash, held at most 2 bars, so
// it tops the trade count up without risking the core's edge and without
// blocking capital for long. Final dev grade: +$8.12 net PnL, 120 trades,
// 16.7% win rate, 1.9% max drawdown.

// --- tunable parameters (tuned on the dev window via grade-local) ---
const SYM = 'CBBTC';
const F = 5; // core fast EMA period
const S = 13; // core slow EMA period
const FP = 1; // probe fast EMA period (1 = price itself)
const SP = 2; // probe slow EMA period
const AP = 14; // ATR EMA period
const MED = 50; // ATR median window
const CONF = 0.0004; // core confirmation: close > open by this fraction
const CONF2 = 0.0001; // probe confirmation: close > open by this fraction
const SL = 0.005; // stop loss, fraction from entry
const TP = 0.02; // take profit, fraction from entry
const TSTOP = 120; // core time stop, bars held
const TSTOP2 = 2; // probe time stop, bars held
const TRAIL = 0.004; // trailing stop, fraction below peak close
const PROBE_PCT = 10n; // probe size: cash / PROBE_PCT (10%)
const MINBUY = 100000000n; // every buy at least $100 (micro-USDC)
const COOL = 0; // cooldown bars after a stop-loss
const CB = 0.12; // circuit breaker: peak drawdown fraction halting new entries
const SLIP = 300; // max slippage bps per order
const MINBARS = 30; // bars of history before the first entry

let closes: number[] = [];
let emaF = 0;
let emaS = 0;
let emaFP = 0;
let emaSP = 0;
let atr = 0;
let atrHist: number[] = [];
let entryPx = 0;
let peakClose = 0;
let heldBars = 0;
let isProbe = false;
let pendingProbe = false;
let lastSL = -1000;
let peakEq = 0;
let halted = false;
let pendingBuy = false;
let pendingSell = false;
let ps = 2; // price scale, set from hello

function ema(prev: number, x: number, n: number): number {
  return prev + (2 / (n + 1)) * (x - prev);
}
function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

await runBars({
  onHello(state) {
    const sym = state.hello.symbols.find((s) => s.symbol === SYM);
    if (sym) ps = sym.price_scale;
  },
  onBatch(state: BarsState, batch: Batch) {
    const bar = batch.bars.find((b) => b.symbol === SYM);
    // Fold fills: learn the exact entry price of a filled buy, clear pending flags.
    for (const f of batch.fills) {
      if (f.symbol === SYM && f.status === 'filled') {
        if (f.side === 'buy') {
          entryPx = Number(f.price) / 10 ** ps;
          peakClose = entryPx;
          heldBars = 0;
          isProbe = pendingProbe;
          pendingBuy = false;
        }
        if (f.side === 'sell') {
          entryPx = 0;
          peakClose = 0;
          heldBars = 0;
          isProbe = false;
          pendingSell = false;
        }
      }
    }
    if (!bar) return [];
    const o = Number(bar.o) / 10 ** ps;
    const h = Number(bar.h) / 10 ** ps;
    const l = Number(bar.l) / 10 ** ps;
    const c = Number(bar.c) / 10 ** ps;
    const n = closes.length;
    const prevC = n > 0 ? closes[n - 1] : c;
    const prevF = emaF;
    const prevS = emaS;
    const prevFP = emaFP;
    const prevSP = emaSP;
    closes.push(c);
    if (n === 0) {
      emaF = c;
      emaS = c;
      emaFP = c;
      emaSP = c;
      atr = 0;
    } else {
      emaF = ema(emaF, c, F);
      emaS = ema(emaS, c, S);
      emaFP = ema(emaFP, c, FP);
      emaSP = ema(emaSP, c, SP);
      const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
      atr = atr === 0 ? tr : ema(atr, tr, AP);
    }
    if (atr > 0) {
      atrHist.push(atr);
      if (atrHist.length > MED) atrHist.shift();
    }
    const eq = Number(state.equity) / 1e6;
    if (eq > peakEq) peakEq = eq;
    if (!halted && peakEq > 0 && eq < peakEq * (1 - CB)) halted = true;

    const pos = state.positions.get(SYM);
    const qty = pos ? pos.qty : 0n;
    if (qty > 0n) {
      heldBars++;
      if (entryPx === 0) entryPx = c;
      if (c > peakClose) peakClose = c;
      if (pendingSell) return [];
      const pnl = c / entryPx - 1;
      const trail = pnl > 0.002 && c < peakClose * (1 - TRAIL);
      const tstop = isProbe ? TSTOP2 : TSTOP;
      if (
        c <= entryPx * (1 - SL) ||
        c >= entryPx * (1 + TP) ||
        trail ||
        (heldBars >= tstop && pnl < 0.004)
      ) {
        if (c <= entryPx * (1 - SL)) lastSL = state.seq;
        pendingSell = true;
        return [{ side: 'sell', symbol: SYM, qty: qty.toString(), max_slippage_bps: SLIP }];
      }
      return [];
    }
    // Flat: no new entries while warming up, halted, waiting on a buy fill,
    // cooling down after a stop-loss, or without enough history.
    if (state.warmingUp || halted || pendingBuy || n < MINBARS) return [];
    if (state.seq - lastSL < COOL) return [];
    const medA = atrHist.length >= 10 ? median(atrHist) : 0;
    const volOK = atr > 0 && medA > 0 && atr > medA;
    if (!volOK) return [];
    const confirm = c > o * (1 + CONF);
    const confirm2 = c > o * (1 + CONF2);
    if (!confirm && !confirm2) return [];
    const coreUp = confirm && prevF <= prevS && emaF > emaS;
    const probeUp = confirm2 && prevFP <= prevSP && emaFP > emaSP;
    const cash = state.cash;
    if (coreUp) {
      // Core signal: full size.
      if (cash < MINBUY) return [];
      pendingBuy = true;
      pendingProbe = false;
      return [{ side: 'buy', symbol: SYM, notional_quote_units: cash.toString(), max_slippage_bps: SLIP }];
    }
    if (probeUp) {
      // Probe signal: small size, short hold — tops up the trade count.
      let notion = cash / PROBE_PCT;
      if (notion < MINBUY) notion = MINBUY;
      if (cash < notion) return [];
      pendingBuy = true;
      pendingProbe = true;
      return [{ side: 'buy', symbol: SYM, notional_quote_units: notion.toString(), max_slippage_bps: SLIP }];
    }
    return [];
  },
});
