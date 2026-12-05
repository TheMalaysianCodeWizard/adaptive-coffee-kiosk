/*
 * simulate.js - Offline evaluation of the adaptive recommendation lane.
 * Usage: node sim/simulate.js            (writes sim/results.csv and prints a summary)
 *
 * Synthetic customers ("personas") have hidden, time-of-day-dependent tastes. Each visit they
 * order 1-2 items drawn from those tastes; their choice does NOT depend on what the kiosk shows,
 * so the comparison measures how well each policy *predicts* the customer, not how much it nudges them.
 * Metric: hit@4 = share of visits where at least one ordered item was in the 4-item lane.
 */
const fs = require("fs");
const path = require("path");
const KioskModel = require("../js/model.js");

const PERSONAS = {
  "Morning commuter": { morning: { americano: 6, bagel: 3, espresso: 2 }, afternoon: { coldbrew: 5, cookie: 2 }, evening: { hotchoc: 2, americano: 2 } },
  "Tea lover": { morning: { chai: 5, muffin: 3 }, afternoon: { matcha: 5, lemonade: 2 }, evening: { chai: 4, cookie: 2 } },
  "Sweet tooth": { morning: { mocha: 4, croissant: 3 }, afternoon: { frappe: 6, cookie: 4 }, evening: { hotchoc: 5, cookie: 3 } },
};
const DAYPART_WEIGHTS = { morning: 0.5, afternoon: 0.35, evening: 0.15 };
const VISITS = 40, RUNS = 300, K = 4;
const STATIC_LANE = ["latte", "americano", "coldbrew", "croissant"];

function pickWeighted(weights, rng) {
  const entries = Object.entries(weights);
  let r = rng() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) { if ((r -= w) <= 0) return k; }
  return entries[entries.length - 1][0];
}

function runOnce(persona, seed) {
  const rng = KioskModel.makeRng(seed);
  const model = new KioskModel(null, { seed: seed + 7 });
  const out = { static: [], prior: [], adaptive: [] };
  for (let v = 0; v < VISITS; v++) {
    const dp = pickWeighted(DAYPART_WEIGHTS, rng);
    const tastes = PERSONAS[persona][dp];
    const first = pickWeighted(tastes, rng);
    const order = [first];
    if (rng() < 0.4) { const rest = { ...tastes }; delete rest[first]; if (Object.keys(rest).length) order.push(pickWeighted(rest, rng)); }

    const adaptiveLane = model.recommend(dp, K).map((r) => r.id);
    const priorLane = Object.entries(KioskModel.emptyState().bandit[dp]).sort((a, b) => b[1].a / (b[1].a + b[1].b) - a[1].a / (a[1].a + a[1].b)).slice(0, K).map(([id]) => id);
    const hit = (lane) => (order.some((id) => lane.includes(id)) ? 1 : 0);
    out.static.push(hit(STATIC_LANE));
    out.prior.push(hit(priorLane));
    out.adaptive.push(hit(adaptiveLane));
    model.recordOrder(dp, order.map((id) => ({ id })), adaptiveLane);
  }
  return out;
}

const curves = { static: Array(VISITS).fill(0), prior: Array(VISITS).fill(0), adaptive: Array(VISITS).fill(0) };
const perPersona = {};
let n = 0;
for (const persona of Object.keys(PERSONAS)) {
  perPersona[persona] = { static: 0, prior: 0, adaptive: 0, adaptiveLast10: 0 };
  for (let r = 0; r < RUNS; r++) {
    const res = runOnce(persona, r * 101 + persona.length);
    for (const k of Object.keys(curves)) res[k].forEach((h, i) => (curves[k][i] += h));
    for (const k of ["static", "prior", "adaptive"]) perPersona[persona][k] += res[k].reduce((a, b) => a + b, 0) / VISITS;
    perPersona[persona].adaptiveLast10 += res.adaptive.slice(-10).reduce((a, b) => a + b, 0) / 10;
    n++;
  }
  for (const k in perPersona[persona]) perPersona[persona][k] /= RUNS;
}
for (const k of Object.keys(curves)) curves[k] = curves[k].map((x) => x / n);

const csv = ["visit,static,prior,adaptive", ...curves.static.map((_, i) => `${i + 1},${curves.static[i].toFixed(4)},${curves.prior[i].toFixed(4)},${curves.adaptive[i].toFixed(4)}`)].join("\n");
fs.writeFileSync(path.join(__dirname, "results.csv"), csv + "\n");

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
console.log(`Simulated ${n} customers x ${VISITS} visits`);
console.log("Overall hit@4  static=%s  prior=%s  adaptive=%s", mean(curves.static).toFixed(3), mean(curves.prior).toFixed(3), mean(curves.adaptive).toFixed(3));
console.log("Visits 1-5     static=%s  prior=%s  adaptive=%s", mean(curves.static.slice(0, 5)).toFixed(3), mean(curves.prior.slice(0, 5)).toFixed(3), mean(curves.adaptive.slice(0, 5)).toFixed(3));
console.log("Visits 31-40   static=%s  prior=%s  adaptive=%s", mean(curves.static.slice(-10)).toFixed(3), mean(curves.prior.slice(-10)).toFixed(3), mean(curves.adaptive.slice(-10)).toFixed(3));
console.log(JSON.stringify(perPersona, null, 1));
