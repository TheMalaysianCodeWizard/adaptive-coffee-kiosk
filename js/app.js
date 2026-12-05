/*
 * app.js - User interface for the Adaptive Coffee Kiosk
 * Author: Ming Xuan Low (MSAI-631, University of the Cumberlands)
 * Drafted with assistance from Claude (Anthropic); reviewed and tested by the author.
 *
 * The page renders one of two experiences:
 *  - Static baseline (adaptation off): fixed category order, house favourites, no learned defaults.
 *  - Adaptive (adaptation on): every element below is driven by KioskModel at runtime.
 * Every user interaction is pushed to window.dataLayer (Google Tag Manager-style) and shown in the Event log.
 */
(function () {
  "use strict";
  const M = KioskModel;
  const STORE_KEY = "adaptiveKiosk.v1";
  const SETTINGS_KEY = "adaptiveKiosk.settings.v1";
  const HESITATION_MS = 12000;

  // ---------- persistence (wrapped: storage can be unavailable) ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  let model = M.fromJSON(store.get(STORE_KEY));
  const settings = Object.assign({ adaptive: true, daypart: "auto", layout: "auto" }, safeParse(store.get(SETTINGS_KEY)));
  let cart = [];          // [{ id, size, milk }]
  let shownRecs = [];     // ids in the recommendation lane for this visit (bandit "impressions")
  let idleTimer = null;
  let helpShown = false;
  window.dataLayer = window.dataLayer || [];

  function safeParse(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
  const $ = (id) => document.getElementById(id);
  const item = (id) => M.MENU.find((m) => m.id === id);
  const money = (n) => "$" + n.toFixed(2);
  const daypart = () => (settings.daypart === "auto" ? M.daypartFromHour(new Date().getHours()) : settings.daypart);
  const save = () => { store.set(STORE_KEY, model.toJSON()); store.set(SETTINGS_KEY, JSON.stringify(settings)); };

  function track(event, data) {
    const e = Object.assign({ event, ts: new Date().toISOString(), daypart: daypart(), adaptive: settings.adaptive }, data || {});
    window.dataLayer.push(e);
    if (window.dataLayer.length > 300) window.dataLayer.shift();
    if (!$("drawer").classList.contains("hidden") && $("drawer").dataset.kind === "log") renderLog();
  }

  // ---------- rendering ----------
  function layoutMode() {
    if (!settings.adaptive) return "guided";
    return settings.layout === "auto" ? model.suggestedMode() : settings.layout;
  }

  function cardHTML(m, why) {
    return `<button class="card" data-id="${m.id}" aria-label="${m.name}, ${money(m.price)}${why ? ". " + why : ""}"${why ? ` title="${why}"` : ""}>
      <span class="icon" aria-hidden="true">${m.icon}</span>
      <span class="name">${m.name}</span>
      <span class="desc">${m.desc}</span>
      ${why ? `<span class="why">${why}</span>` : ""}
      <span class="price">${money(m.price)}</span>
    </button>`;
  }

  function pickRecommendations() {
    const dp = daypart();
    if (settings.adaptive) {
      shownRecs = model.recommend(dp, 4).map((r) => r.id);
    } else {
      shownRecs = ["latte", "americano", "coldbrew", "croissant"]; // fixed "house favourites"
    }
    track("recommendations_shown", { items: shownRecs.slice() });
  }

  function render() {
    const dp = daypart();
    const mode = layoutMode();
    document.body.classList.toggle("compact", mode === "compact");
    document.body.classList.toggle("guided", mode === "guided");

    $("statusBar").textContent = settings.adaptive
      ? `Adaptive mode · ${dp} · ${model.orderCount} past order${model.orderCount === 1 ? "" : "s"} learned · ${mode} layout`
      : "Static baseline · the menu is the same for everyone";

    // "Your usual" / "Order again"
    const usual = settings.adaptive ? model.usualOrder() : null;
    const last = settings.adaptive ? model.lastOrder() : null;
    const us = $("usualSection");
    if (usual || last) {
      const lines = usual || last;
      const label = lines.map((l) => item(l.id).name + (l.size ? ` (${l.size}${l.milk ? ", " + l.milk : ""})` : "")).join(" + ");
      us.innerHTML = `<div><strong>${usual ? "Your usual?" : "Order again?"}</strong><div>${label}</div></div>
        <button id="usualBtn">${usual ? "Add my usual" : "Add last order"}</button>`;
      us.classList.remove("hidden");
      $("usualBtn").onclick = () => {
        lines.forEach((l) => cart.push({ id: l.id, size: l.size, milk: l.milk }));
        track("one_tap_reorder", { type: usual ? "usual" : "last", items: lines.map((l) => l.id) });
        renderCart(); toast("Added to your order");
      };
    } else us.classList.add("hidden");

    // Recommendation lane
    $("recTitle").textContent = settings.adaptive ? "Recommended for you" : "House favourites";
    $("recHint").textContent = settings.adaptive ? "Learns from what you order · tap “What it learned” to see why" : "Fixed list (adaptation off)";
    $("recLane").className = "lane rec";
    $("recLane").innerHTML = shownRecs.map((id) => cardHTML(item(id), settings.adaptive ? model.explain(id, dp) : "")).join("");

    // Menu, category order adapts to the user
    const cats = settings.adaptive ? model.categoryOrder() : M.CATEGORIES;
    $("catNav").innerHTML = cats.map((c) => `<a href="#cat-${slug(c)}">${c}</a>`).join("");
    $("menu").innerHTML = cats.map((c) => `<section class="cat" id="cat-${slug(c)}"><h2>${c}</h2>
      <div class="grid">${M.MENU.filter((m) => m.cat === c).map((m) => cardHTML(m)).join("")}</div></section>`).join("");

    document.querySelectorAll(".card").forEach((b) => b.addEventListener("click", () => openItem(b.dataset.id, b.closest(".rec") ? "recommendation" : "menu")));
    renderCart();
    armIdleTimer();
  }
  const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-");

  function renderCart() {
    const ul = $("cartList");
    if (!cart.length) ul.innerHTML = `<li class="cart-empty">Nothing yet. Tap an item to add it.</li>`;
    else ul.innerHTML = cart.map((l, i) => {
      const m = item(l.id);
      const opts = [l.size, l.milk && l.milk + " milk"].filter(Boolean).join(", ");
      return `<li><div>${m.icon} ${m.name}${opts ? `<div class="opts">${opts}</div>` : ""}</div>
        <div>${money(m.price)} <button class="rm" data-i="${i}" aria-label="Remove ${m.name}">✕</button></div></li>`;
    }).join("");
    ul.querySelectorAll(".rm").forEach((b) => (b.onclick = () => {
      const [l] = cart.splice(+b.dataset.i, 1);
      track("remove_from_cart", { item: l.id });
      renderCart();
    }));
    $("cartTotal").textContent = money(cart.reduce((s, l) => s + item(l.id).price, 0));
    $("checkoutBtn").disabled = !cart.length;

    // Co-occurrence suggestions
    const pairs = settings.adaptive ? model.pairsFor([...new Set(cart.map((l) => l.id))]) : [];
    $("pairBox").classList.toggle("hidden", !pairs.length);
    $("pairList").innerHTML = pairs.map((p) => `<button data-id="${p.id}">${item(p.id).icon} Add ${item(p.id).name} · ${money(item(p.id).price)}</button>`).join("");
    $("pairList").querySelectorAll("button").forEach((b) => (b.onclick = () => openItem(b.dataset.id, "pairing")));
  }

  // ---------- item dialog with learned defaults ----------
  let pending = null;
  function openItem(id, source) {
    const m = item(id);
    pending = { id, source };
    track("view_item", { item: id, source });
    resetIdle();
    $("dlgName").textContent = `${m.icon} ${m.name} · ${money(m.price)}`;
    $("dlgDesc").textContent = m.desc;
    const pref = settings.adaptive ? model.preferredOptions(id) : {};
    const learned = [pref.size, pref.milk && pref.milk + " milk"].filter(Boolean);
    $("dlgLearned").textContent = learned.length ? `Pre-selected from your past orders: ${learned.join(", ")}` : "";
    $("dlgLearned").classList.toggle("hidden", !learned.length);
    $("sizeSet").classList.toggle("hidden", !m.sizes);
    $("milkSet").classList.toggle("hidden", !m.milk);
    $("sizeOpts").innerHTML = chips("size", M.SIZES, pref.size || "Medium");
    $("milkOpts").innerHTML = chips("milk", M.MILKS, pref.milk || "Whole");
    $("itemDialog").showModal();
  }
  function chips(name, opts, sel) {
    return opts.map((o) => `<label><input type="radio" name="${name}" value="${o}" ${o === sel ? "checked" : ""}/> ${o}</label>`).join("");
  }
  $("itemDialog").addEventListener("close", () => {
    if ($("itemDialog").returnValue !== "add" || !pending) return;
    const m = item(pending.id);
    const f = new FormData($("itemForm"));
    const line = { id: m.id, size: m.sizes ? f.get("size") : undefined, milk: m.milk ? f.get("milk") : undefined };
    const pref = settings.adaptive ? model.preferredOptions(m.id) : {};
    cart.push(line);
    track("add_to_cart", { item: m.id, source: pending.source, size: line.size, milk: line.milk,
      kept_learned_default: !!pref.size && pref.size === line.size && (!m.milk || pref.milk === line.milk) });
    pending = null;
    renderCart();
  });

  // ---------- checkout: the moment the model learns ----------
  $("checkoutBtn").onclick = () => {
    if (!cart.length) return;
    const dp = daypart();
    const ids = cart.map((l) => l.id);
    const hit = ids.some((id) => shownRecs.includes(id));
    track("purchase", { items: ids, value: +cart.reduce((s, l) => s + item(l.id).price, 0).toFixed(2), recommendation_hit: hit });
    if (settings.adaptive) model.recordOrder(dp, cart, shownRecs);
    save();
    cart = [];
    helpShown = false;
    $("helpBanner").classList.add("hidden");
    toast(settings.adaptive ? "Order placed. The kiosk updated what it knows about you." : "Order placed.");
    pickRecommendations();
    render();
  };

  // ---------- hesitation detection -> contextual help ----------
  function armIdleTimer() {
    clearTimeout(idleTimer);
    if (cart.length || helpShown || layoutMode() === "compact") return;
    idleTimer = setTimeout(() => {
      if (cart.length || $("itemDialog").open) return;
      helpShown = true;
      if (settings.adaptive) model.noteHesitation();
      save();
      const top = shownRecs.slice(0, 2).map((id) => item(id).name).join(" or ");
      $("helpText").textContent = `Most people start with ${top} in the ${daypart()}. Tap any card to see sizes and milk options.`;
      $("helpBanner").classList.remove("hidden");
      track("hesitation_detected", { idle_ms: HESITATION_MS });
    }, HESITATION_MS);
  }
  function resetIdle() { if (!helpShown) armIdleTimer(); }
  ["pointermove", "keydown", "scroll"].forEach((ev) => window.addEventListener(ev, resetIdle, { passive: true }));
  $("helpDismiss").onclick = () => { $("helpBanner").classList.add("hidden"); track("help_dismissed"); };

  // ---------- transparency panels ----------
  function openDrawer(kind) {
    const d = $("drawer");
    d.dataset.kind = kind;
    d.classList.remove("hidden");
    $("logBtn").setAttribute("aria-expanded", kind === "log");
    $("insightsBtn").setAttribute("aria-expanded", kind === "insights");
    kind === "log" ? renderLog() : renderInsights();
  }
  function renderLog() {
    $("drawerTitle").textContent = "Event log (window.dataLayer)";
    $("drawerBody").innerHTML = window.dataLayer.slice(-25).reverse()
      .map((e) => `<pre>${escapeHTML(JSON.stringify(e))}</pre>`).join("") || "<p>No events yet.</p>";
  }
  function renderInsights() {
    const dp = daypart();
    const arms = model.s.bandit[dp];
    const rows = M.MENU.map((m) => ({ m, p: arms[m.id].a / (arms[m.id].a + arms[m.id].b) })).sort((a, b) => b.p - a.p);
    $("drawerTitle").textContent = `What the kiosk has learned (${dp})`;
    const usuals = model.usuals().map((u) => item(u.id).name).join(", ") || "none yet";
    $("drawerBody").innerHTML = `
      <p>Orders learned: <strong>${model.orderCount}</strong> · Hesitations: <strong>${model.s.hesitations}</strong> · Suggested layout: <strong>${model.suggestedMode()}</strong></p>
      <p>Usuals (decayed frequency): ${usuals}</p>
      <p>Category order: ${model.categoryOrder().join(" → ")}</p>
      <p>Estimated chance you pick each item in the ${dp} (Beta posterior mean):</p>
      ${rows.map((r) => `<div class="bar"><span>${r.m.name}</span><span class="track"><span class="fill" style="display:block;width:${(r.p * 100).toFixed(0)}%"></span></span><span>${(r.p * 100).toFixed(0)}%</span></div>`).join("")}`;
  }
  const escapeHTML = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  $("logBtn").onclick = () => openDrawer("log");
  $("insightsBtn").onclick = () => openDrawer("insights");
  $("drawerClose").onclick = () => { $("drawer").classList.add("hidden"); $("logBtn").setAttribute("aria-expanded", false); $("insightsBtn").setAttribute("aria-expanded", false); };

  // ---------- controls ----------
  $("adaptiveToggle").checked = settings.adaptive;
  $("daypartSel").value = settings.daypart;
  $("layoutSel").value = settings.layout;
  $("adaptiveToggle").onchange = (e) => { settings.adaptive = e.target.checked; save(); track("toggle_adaptation", { on: settings.adaptive }); pickRecommendations(); render(); };
  $("daypartSel").onchange = (e) => { settings.daypart = e.target.value; save(); track("change_daypart", { value: e.target.value }); pickRecommendations(); render(); };
  $("layoutSel").onchange = (e) => { settings.layout = e.target.value; save(); track("change_layout", { value: e.target.value }); render(); };
  $("resetBtn").onclick = () => {
    model = new M(); cart = []; store.del(STORE_KEY);
    track("reset_learning"); toast("Learning cleared"); pickRecommendations(); render();
  };

  let toastT;
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 2200); }

  // expose for automated tests / demos
  window.__kiosk = { get model() { return model; }, get cart() { return cart; }, get shown() { return shownRecs; } };

  track("page_view");
  pickRecommendations();
  render();
})();
