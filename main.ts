import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

// BTC 4h scalp race bot — a patient scalper that only swings when the move is
// bigger than its cost. Long only, one position, full-size entries, tight
// exits. All decisions are pure functions of the bars seen so far: no clock,
// no environment, no randomness — two runs on the same data decide the same.

const SYM = 'CBBTC';
// --- tunable parameters (tuned on the dev window via grade-local) ---
const F = 5; // fast EMA period
const S = 13; // slow EMA period
const AP = 14; // ATR EMA period
const MED = 50; // ATR median window
const CONF = 0.0002; // close>open confirmation, fraction
const BN = 10; // breakout lookback, bars
const BR = 1.2; // breakout bar range multiple of ATR
const SL = 0.005; // stop loss, fraction from entry
const TP = 0.01; // take profit, fraction from entry
const TSTOP = 30; // time stop, bars held
const STALL = 0.3; // stall exit: (open-close) > STALL*ATR while in profit
const COOL = 5; // cooldown bars after a stop-loss
const CB = 0.12; // circuit breaker: peak drawdown fraction halting new entries
const SLIP = 300; // max slippage bps per order
const MINBARS = 30; // bars of history before the first entry

let closes: number[] = [];
let emaF = 0;
let emaS = 0;
let atr = 0;
let atrHist: number[] = [];
let entryPx = 0;
let heldBars = 0;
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
          heldBars = 0;
          pendingBuy = false;
        }
        if (f.side === 'sell') {
          entryPx = 0;
          heldBars = 0;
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
    closes.push(c);
    if (n === 0) {
      emaF = c;
      emaS = c;
      atr = 0;
    } else {
      emaF = ema(emaF, c, F);
      emaS = ema(emaS, c, S);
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
      if (pendingSell) return [];
      const pnl = c / entryPx - 1;
      const crossDown = prevF > prevS && emaF < emaS;
      const stall = pnl > 0.001 && o - c > STALL * atr;
      if (
        c <= entryPx * (1 - SL) ||
        c >= entryPx * (1 + TP) ||
        crossDown ||
        stall ||
        (heldBars >= TSTOP && pnl < 0.004)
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
    const crossUp = prevF <= prevS && emaF > emaS;
    const confirm = c > o * (1 + CONF);
    let hi = -Infinity;
    for (let i = Math.max(0, n - BN); i < n; i++) if (closes[i] > hi) hi = closes[i];
    const breakout = c > hi && h - l > BR * atr;
    if ((crossUp && confirm && volOK) || breakout) {
      const cash = state.cash;
      if (cash < 100000000n) return [];
      pendingBuy = true;
      return [{ side: 'buy', symbol: SYM, notional_quote_units: cash.toString(), max_slippage_bps: SLIP }];
    }
    return [];
  },
});
