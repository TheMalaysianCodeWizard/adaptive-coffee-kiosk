// Unit tests for the learning engine. Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const KioskModel = require("../js/model.js");

const order = (m, dp, ids, shown = []) => m.recordOrder(dp, ids.map((id) => (typeof id === "string" ? { id } : id)), shown);

test("cold start recommends daypart favourites", () => {
  const m = new KioskModel(null, { seed: 1 });
  let hits = 0;
  for (let i = 0; i < 200; i++) hits += m.recommend("morning", 4).filter((r) => ["latte", "americano", "croissant", "cappuccino"].includes(r.id)).length;
  assert.ok(hits / 200 > 1.5, "priors should favour morning items");
});

test("bandit learns a repeated choice", () => {
  const m = new KioskModel(null, { seed: 2 });
  for (let i = 0; i < 8; i++) order(m, "afternoon", ["matcha"], m.recommend("afternoon").map((r) => r.id));
  let top = 0;
  for (let i = 0; i < 100; i++) if (m.recommend("afternoon", 4).some((r) => r.id === "matcha")) top++;
  assert.ok(top > 90);
});

test("learning is context-specific", () => {
  const m = new KioskModel(null, { seed: 3 });
  for (let i = 0; i < 8; i++) order(m, "evening", ["chai"]);
  const arm = (dp) => m.s.bandit[dp].chai.a / (m.s.bandit[dp].chai.a + m.s.bandit[dp].chai.b);
  assert.ok(arm("evening") > arm("morning"));
});

test("co-occurrence suggests learned pairs", () => {
  const m = new KioskModel(null, { seed: 4 });
  for (let i = 0; i < 4; i++) order(m, "morning", ["mocha", "muffin"]);
  assert.strictEqual(m.pairsFor(["mocha"])[0].id, "muffin");
});

test("preferred size and milk become defaults", () => {
  const m = new KioskModel();
  order(m, "morning", [{ id: "latte", size: "Large", milk: "Oat" }]);
  order(m, "morning", [{ id: "latte", size: "Large", milk: "Oat" }]);
  assert.deepStrictEqual(m.preferredOptions("latte"), { size: "Large", milk: "Oat" });
});

test("identical consecutive orders become 'your usual'", () => {
  const m = new KioskModel();
  assert.strictEqual(m.usualOrder(), null);
  order(m, "morning", [{ id: "americano", size: "Small" }]);
  order(m, "morning", [{ id: "americano", size: "Small" }]);
  assert.strictEqual(m.usualOrder()[0].id, "americano");
});

test("layout switches to compact after experience, stays guided if user hesitates", () => {
  const m = new KioskModel();
  assert.strictEqual(m.suggestedMode(), "guided");
  for (let i = 0; i < 3; i++) order(m, "morning", ["espresso"]);
  assert.strictEqual(m.suggestedMode(), "compact");
  for (let i = 0; i < 4; i++) m.noteHesitation();
  assert.strictEqual(m.suggestedMode(), "guided");
});

test("category order follows behaviour", () => {
  const m = new KioskModel();
  order(m, "afternoon", ["cookie", "muffin"]);
  assert.strictEqual(m.categoryOrder()[0], "Bakery");
});

test("state round-trips and bad JSON falls back safely", () => {
  const m = new KioskModel();
  order(m, "morning", ["latte"]);
  assert.strictEqual(KioskModel.fromJSON(m.toJSON()).orderCount, 1);
  assert.strictEqual(KioskModel.fromJSON("{not json").orderCount, 0);
});
