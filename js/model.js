/*
 * model.js - Learning engine for the Adaptive Coffee Kiosk
 * Author: Ming Xuan Low (MSAI-631, University of the Cumberlands)
 * Drafted with assistance from Claude (Anthropic); reviewed and tested by the author.
 *
 * Four small, explainable learners:
 *  1. Contextual Thompson-sampling bandit (Beta-Bernoulli) per (time-of-day, item)
 *     -> ranks the "Recommended for you" lane.
 *  2. Item co-occurrence model (Laplace-smoothed conditional probability)
 *     -> "Pairs well with" suggestions for the cart.
 *  3. Exponentially decayed frequency
 *     -> "Your usuals", category ordering, preferred size/milk defaults.
 *  4. Simple interaction heuristics (order count, hesitation count)
 *     -> guided (novice) vs. compact (expert) layout.
 *
 * Works in the browser (window.KioskModel) and in Node (module.exports) so it can be unit-tested
 * and used in the offline simulation (sim/simulate.js).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KioskModel = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MENU = [
    { id: "espresso", name: "Espresso", cat: "Espresso Bar", price: 2.75, icon: "☕", desc: "A double shot, rich and syrupy.", sizes: false },
    { id: "americano", name: "Americano", cat: "Espresso Bar", price: 3.25, icon: "☕", desc: "Espresso lengthened with hot water.", sizes: true },
    { id: "latte", name: "Caffè Latte", cat: "Espresso Bar", price: 4.5, icon: "🥛", desc: "Espresso with steamed milk and light foam.", sizes: true, milk: true },
    { id: "cappuccino", name: "Cappuccino", cat: "Espresso Bar", price: 4.25, icon: "☕", desc: "Equal parts espresso, milk and foam.", sizes: true, milk: true },
    { id: "mocha", name: "Mocha", cat: "Espresso Bar", price: 4.95, icon: "🍫", desc: "Espresso, chocolate and steamed milk.", sizes: true, milk: true },
    { id: "coldbrew", name: "Cold Brew", cat: "Cold Drinks", price: 4.25, icon: "🧊", desc: "Steeped 18 hours, smooth and bold.", sizes: true },
    { id: "icedlatte", name: "Iced Latte", cat: "Cold Drinks", price: 4.75, icon: "🧋", desc: "Espresso and cold milk over ice.", sizes: true, milk: true },
    { id: "frappe", name: "Caramel Frappé", cat: "Cold Drinks", price: 5.5, icon: "🥤", desc: "Blended ice, caramel and coffee.", sizes: true, milk: true },
    { id: "lemonade", name: "Berry Lemonade", cat: "Cold Drinks", price: 3.95, icon: "🍋", desc: "Fresh lemonade with mixed berries.", sizes: true },
    { id: "chai", name: "Chai Latte", cat: "Tea & More", price: 4.5, icon: "🍵", desc: "Spiced black tea with steamed milk.", sizes: true, milk: true },
    { id: "matcha", name: "Matcha Latte", cat: "Tea & More", price: 4.95, icon: "🍵", desc: "Stone-ground green tea with milk.", sizes: true, milk: true },
    { id: "hotchoc", name: "Hot Chocolate", cat: "Tea & More", price: 3.75, icon: "🍫", desc: "Dark chocolate and steamed milk.", sizes: true, milk: true },
    { id: "croissant", name: "Butter Croissant", cat: "Bakery", price: 3.25, icon: "🥐", desc: "Flaky, baked every morning.", sizes: false },
    { id: "muffin", name: "Blueberry Muffin", cat: "Bakery", price: 3.5, icon: "🧁", desc: "Moist muffin with a crumb top.", sizes: false },
    { id: "bagel", name: "Everything Bagel", cat: "Bakery", price: 3.75, icon: "🥯", desc: "Toasted, with cream cheese.", sizes: false },
    { id: "cookie", name: "Chocolate Chip Cookie", cat: "Bakery", price: 2.5, icon: "🍪", desc: "Warm, chewy, generously chipped.", sizes: false },
  ];
  const CATEGORIES = ["Espresso Bar", "Cold Drinks", "Tea & More", "Bakery"];
  const SIZES = ["Small", "Medium", "Large"];
  const MILKS = ["Whole", "Oat", "Almond", "Skim"];
  const DAYPARTS = ["morning", "afternoon", "evening"];

  // Prior knowledge used before the user has any history ("cold start").
  // Expressed as pseudo-counts so that real behaviour quickly dominates.
  const PRIOR_POPULAR = {
    morning: ["latte", "americano", "croissant", "cappuccino"],
    afternoon: ["icedlatte", "coldbrew", "cookie", "frappe"],
    evening: ["chai", "hotchoc", "cookie", "matcha"],
  };
  const PRIOR_PAIRS = [["latte", "croissant"], ["americano", "bagel"], ["coldbrew", "cookie"], ["chai", "muffin"], ["hotchoc", "cookie"], ["cappuccino", "croissant"]];

  const HALF_LIFE_ORDERS = 6; // decayed frequency half-life, in orders
  const DECAY = Math.pow(0.5, 1 / HALF_LIFE_ORDERS);
  const EXPERT_AFTER_ORDERS = 3;

  function daypartFromHour(h) {
    if (h >= 5 && h < 11) return "morning";
    if (h >= 11 && h < 17) return "afternoon";
    return "evening";
  }

  // ---- random sampling helpers (seedable for reproducible simulations) ----
  function makeRng(seed) {
    if (seed === undefined) return Math.random;
    let s = seed >>> 0;
    return function () { // mulberry32
      s += 0x6d2b79f5; let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussian(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function sampleGamma(k, rng) { // Marsaglia-Tsang
    if (k < 1) return sampleGamma(k + 1, rng) * Math.pow(rng(), 1 / k);
    const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x, v;
      do { x = gaussian(rng); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      const u = rng();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  function sampleBeta(a, b, rng) {
    const x = sampleGamma(a, rng), y = sampleGamma(b, rng);
    return x / (x + y);
  }

  function emptyState() {
    const bandit = {};
    for (const dp of DAYPARTS) {
      bandit[dp] = {};
      for (const it of MENU) {
        const popular = PRIOR_POPULAR[dp].includes(it.id);
        bandit[dp][it.id] = { a: popular ? 2 : 1, b: popular ? 2 : 3 };
      }
    }
    const pairs = {};
    for (const [x, y] of PRIOR_PAIRS) {
      pairs[x + "|" + y] = 1; pairs[y + "|" + x] = 1;
    }
    return {
      version: 1,
      bandit, pairs,
      itemFreq: {}, catFreq: {}, itemCount: {},
      prefs: {}, // itemId -> { size: {Small: w}, milk: {Oat: w} }
      orders: [], // [{ items:[ids], daypart, ts }]
      hesitations: 0,
    };
  }

  class KioskModel {
    constructor(state, opts) {
      this.s = state || emptyState();
      this.rng = makeRng(opts && opts.seed);
    }
    static fromJSON(json) {
      try { const s = JSON.parse(json); if (s && s.version === 1) return new KioskModel(s); } catch (e) { /* fall through */ }
      return new KioskModel();
    }
    toJSON() { return JSON.stringify(this.s); }

    get orderCount() { return this.s.orders.length; }

    // ---------- 1. Contextual bandit ----------
    /** Rank items for the recommendation lane. Thompson sampling: draw one value per item
     *  from its Beta posterior for this daypart; higher draws rank first. */
    recommend(daypart, k = 4, exclude = []) {
      const arms = this.s.bandit[daypart];
      return MENU.filter((m) => !exclude.includes(m.id))
        .map((m) => ({ id: m.id, score: sampleBeta(arms[m.id].a, arms[m.id].b, this.rng), mean: arms[m.id].a / (arms[m.id].a + arms[m.id].b) }))
        .sort((x, y) => y.score - x.score)
        .slice(0, k);
    }
    /** Update after a checkout. shown = items that were in the lane; ordered = items bought. */
    learnFromOrder(daypart, shown, ordered) {
      const arms = this.s.bandit[daypart];
      const set = new Set(ordered);
      for (const id of shown) {
        if (set.has(id)) arms[id].a += 1;
        else arms[id].b += 0.5; // softer penalty: not choosing != disliking
      }
      for (const id of set) if (!shown.includes(id)) arms[id].a += 1; // learn from the full menu too
    }

    // ---------- 2. Co-occurrence ("pairs well with") ----------
    pairsFor(cartIds, k = 2) {
      if (!cartIds.length) return [];
      const scores = {};
      for (const m of MENU) {
        if (cartIds.includes(m.id)) continue;
        let s = 0;
        for (const c of cartIds) {
          const joint = this.s.pairs[c + "|" + m.id] || 0;
          const base = (this.s.itemCount[c] || 0) + 1;
          s += (joint + 0.01) / (base + MENU.length * 0.01); // Laplace-smoothed P(m | c)
        }
        scores[m.id] = s / cartIds.length;
      }
      return Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, k)
        .filter(([, v]) => v > 0.05).map(([id, v]) => ({ id, p: v }));
    }

    // ---------- 3. Decayed frequency ----------
    usuals(k = 3) {
      return Object.entries(this.s.itemFreq).sort((a, b) => b[1] - a[1]).slice(0, k)
        .filter(([, v]) => v >= 0.9).map(([id, w]) => ({ id, w }));
    }
    categoryOrder() {
      return [...CATEGORIES].sort((a, b) => (this.s.catFreq[b] || 0) - (this.s.catFreq[a] || 0));
    }
    preferredOptions(itemId) {
      const p = this.s.prefs[itemId];
      const top = (o) => (o ? Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined);
      return { size: top(p && p.size), milk: top(p && p.milk) };
    }
    /** If the last two orders were identical, offer one-tap "your usual". */
    usualOrder() {
      const o = this.s.orders;
      if (o.length < 2) return null;
      const key = (x) => x.lines.map((l) => l.id + ":" + (l.size || "") + ":" + (l.milk || "")).sort().join(",");
      return key(o[o.length - 1]) === key(o[o.length - 2]) ? o[o.length - 1].lines : null;
    }
    lastOrder() { return this.s.orders.length ? this.s.orders[this.s.orders.length - 1].lines : null; }

    // ---------- 4. Expertise / guidance ----------
    suggestedMode() {
      if (this.orderCount >= EXPERT_AFTER_ORDERS && this.s.hesitations <= this.orderCount) return "compact";
      return "guided";
    }
    noteHesitation() { this.s.hesitations += 1; }

    /** Record a completed order. lines = [{id, size, milk, qty}] */
    recordOrder(daypart, lines, shown) {
      const ids = [...new Set(lines.map((l) => l.id))];
      // decay old evidence so tastes can drift
      for (const k in this.s.itemFreq) this.s.itemFreq[k] *= DECAY;
      for (const k in this.s.catFreq) this.s.catFreq[k] *= DECAY;
      for (const l of lines) {
        const item = MENU.find((m) => m.id === l.id);
        this.s.itemFreq[l.id] = (this.s.itemFreq[l.id] || 0) + 1;
        this.s.catFreq[item.cat] = (this.s.catFreq[item.cat] || 0) + 1;
        const p = (this.s.prefs[l.id] = this.s.prefs[l.id] || { size: {}, milk: {} });
        if (l.size) p.size[l.size] = (p.size[l.size] || 0) + 1;
        if (l.milk) p.milk[l.milk] = (p.milk[l.milk] || 0) + 1;
      }
      for (const a of ids) {
        this.s.itemCount[a] = (this.s.itemCount[a] || 0) + 1;
        for (const b of ids) if (a !== b) this.s.pairs[a + "|" + b] = (this.s.pairs[a + "|" + b] || 0) + 1;
      }
      this.learnFromOrder(daypart, shown || [], ids);
      this.s.orders.push({ lines: lines.map((l) => ({ ...l })), daypart, ts: Date.now() });
      if (this.s.orders.length > 200) this.s.orders.shift();
    }

    /** Human-readable reason shown beside a recommendation (explainability). */
    explain(itemId, daypart) {
      const arm = this.s.bandit[daypart][itemId];
      const n = Math.round(arm.a + arm.b - 4);
      const freq = this.s.itemFreq[itemId] || 0;
      if (freq >= 1.5) return "You order this often";
      if (n >= 2 && arm.a / (arm.a + arm.b) > 0.5) return `Popular with you in the ${daypart}`;
      if (PRIOR_POPULAR[daypart].includes(itemId) && n < 2) return `Popular in the ${daypart}`;
      return "Something new to try";
    }
  }

  KioskModel.MENU = MENU;
  KioskModel.CATEGORIES = CATEGORIES;
  KioskModel.SIZES = SIZES;
  KioskModel.MILKS = MILKS;
  KioskModel.DAYPARTS = DAYPARTS;
  KioskModel.daypartFromHour = daypartFromHour;
  KioskModel.makeRng = makeRng;
  KioskModel.emptyState = emptyState;
  return KioskModel;
});
