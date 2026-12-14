#!/usr/bin/env node
'use strict';
/* Measures the message and link checkers on the hand-written sets in eval/.
   Usage:  node scripts/eval_sets.js [--root <path to another checkout>] [--verbose]
   --root runs the same sets against another copy of the code (for example the previous release), so a before/after
   comparison uses one script and one data set.

   A message is "flagged" when the verdict is suspicious or scam; a link is "flagged" when it is suspicious or scam.
   Positive class = scam. Precision = flagged scams / all flagged; recall = flagged scams / all scams.
   The dev set was used to choose rules, so its numbers are optimistic. The held-out set never was: quote that one. */
const path = require('path');

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const ROOT = path.resolve(rootAt >= 0 ? args[rootAt + 1] : path.join(__dirname, '..'));
const VERBOSE = args.includes('--verbose') || args.includes('-v');
const DATA = path.join(__dirname, '..', 'eval');

require(path.join(ROOT, 'lib', 'urlmodel.js'));          // installs the domain-name model, as the site does
const Msg = require(path.join(ROOT, 'lib', 'msgcheck.js'));
const Link = require(path.join(ROOT, 'lib', 'linkcheck.js'));

const pct = x => (Number.isFinite(x) ? (100 * x).toFixed(1) : '  n/a');
function quantile(sorted, q) { if (!sorted.length) return 0; const i = Math.min(sorted.length - 1, Math.floor(q * sorted.length)); return sorted[i]; }

// Confusion matrix and the three numbers an interviewer asks for.
function metrics(tp, fn, fp, tn) {
  const precision = tp + fp ? tp / (tp + fp) : NaN, recall = tp + fn ? tp / (tp + fn) : NaN;
  return { tp, fn, fp, tn, precision, recall, f1: precision + recall ? 2 * precision * recall / (precision + recall) : NaN };
}

function timed(fn, x) { const t = process.hrtime.bigint(); const r = fn(x); return [r, Number(process.hrtime.bigint() - t) / 1e6]; }

function runMessages(name, set) {
  let tp = 0, fn = 0, fp = 0, tn = 0, calledScam = 0; const missed = [], falseAlarms = [], ms = [];
  for (const { id, text } of set.scams) {
    const [r, t] = timed(Msg.analyzeMessage, text); ms.push(t);
    if (r.level === 'nothing') { fn++; missed.push(id); } else tp++;
    if (r.level === 'scam') calledScam++;
  }
  for (const { id, text } of set.genuine) {
    const [r, t] = timed(Msg.analyzeMessage, text); ms.push(t);
    if (r.level === 'nothing') tn++; else { fp++; falseAlarms.push(id + ' (' + r.codes.join('+') + ')'); }
  }
  return { name, ...metrics(tp, fn, fp, tn), calledScam, scams: set.scams.length, missed, falseAlarms, ms };
}

function runLinks(set) {
  let tp = 0, fn = 0, fp = 0, tn = 0, realCalledOfficial = 0; const missed = [], falseAlarms = [], ms = [];
  for (const u of set.phishing) { const [r, t] = timed(Link.analyzePayload, u); ms.push(t); if (r.level === 'scam' || r.level === 'suspicious') tp++; else { fn++; missed.push(u + ' (' + r.level + ')'); } }
  for (const u of set.real) {
    const [r, t] = timed(Link.analyzePayload, u); ms.push(t);
    if (r.level === 'official') realCalledOfficial++;
    if (r.level === 'scam' || r.level === 'suspicious') { fp++; falseAlarms.push(u + ' (' + r.level + ')'); } else tn++;
  }
  return { name: 'links', ...metrics(tp, fn, fp, tn), realCalledOfficial, real: set.real.length, missed, falseAlarms, ms };
}

function print(r) {
  const s = [...r.ms].sort((a, b) => a - b);
  console.log(`\n${r.name}`);
  console.log(`  confusion  TP ${r.tp}  FN ${r.fn}  FP ${r.fp}  TN ${r.tn}`);
  console.log(`  precision ${pct(r.precision)}%  recall ${pct(r.recall)}%  F1 ${pct(r.f1)}%`);
  if (r.calledScam !== undefined) console.log(`  called "scam" (not just "suspicious"): ${r.calledScam} of ${r.scams}`);
  if (r.realCalledOfficial !== undefined) console.log(`  real links named as the real site: ${r.realCalledOfficial} of ${r.real}`);
  console.log(`  latency per item  median ${quantile(s, 0.5).toFixed(2)} ms  p95 ${quantile(s, 0.95).toFixed(2)} ms  max ${s[s.length - 1].toFixed(2)} ms`);
  if (VERBOSE) { console.log('  missed: ' + (r.missed.join(', ') || 'none')); console.log('  false alarms: ' + (r.falseAlarms.join(', ') || 'none')); }
}

const dev = require(path.join(DATA, 'messages.dev.json'));
const held = require(path.join(DATA, 'messages.heldout.json'));
const links = require(path.join(DATA, 'links.json'));
console.log('FraudShield evaluation on hand-written sets (code: ' + ROOT + ')');
// warm-up: the first call compiles the Hinglish lexicon, which is not what a reader waits for on later messages
Msg.analyzeMessage('warm up');
for (const r of [runMessages('messages: dev (tuned on, optimistic)', dev), runMessages('messages: held-out, clean', held.clean), runMessages('messages: held-out, messy typing', held.messy), runLinks(links)]) print(r);
