(() => {
  const root = document.getElementById("app");
  const CUR = root.dataset.currency;
  const TABLES = Number(root.dataset.tables);
  let table = root.dataset.table ? Number(root.dataset.table) : null;

  let menu = [];
  let cart = [];            // {item, qty, optionIds, choices, note, unit}
  let activeCat = null;
  let pollTimer = null;

  // ---- tiny DOM helper (uses textContent, so nothing typed by a customer can inject HTML)
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k.startsWith("aria-") && typeof v === "boolean") el.setAttribute(k, String(v));
      else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return el;
  }
  const money = (n) => CUR + n;
  const $ = (sel) => document.querySelector(sel);
  
  const CAFE_SLUG = root.dataset.cafeSlug;

const API = {
  menu: `/api/cafe/${encodeURIComponent(CAFE_SLUG)}/menu`,
  orders: `/api/cafe/${encodeURIComponent(CAFE_SLUG)}/orders`,
  orderStatus: (id) =>
    `/api/cafe/${encodeURIComponent(CAFE_SLUG)}/orders/${encodeURIComponent(id)}`
};
  // ---- icon tiles (a real photo replaces the icon when one exists in static/img)
  const TINTS = ["#d5e8de", "#fde7b0", "#d9e4f7", "#f6d9d4"];
  const ICONS = [
    [/cold|iced|shake/i, "🧋"], [/chai|tea/i, "🫖"], [/coffee|cappuccino|latte|espresso|mocha/i, "☕"],
    [/sandwich|toast|burger/i, "🥪"], [/bun|bread|maska|pav/i, "🍞"], [/brownie|cake|pastry|cookie|chocolate/i, "🍫"],
    [/samosa|puff/i, "🥟"], [/maggi|noodle|pasta/i, "🍜"], [/juice|lemon/i, "🍹"],
  ];
  function icon(it) {
    const hit = ICONS.find(([re]) => re.test(it.name)) || ICONS.find(([re]) => re.test(it.category));
    return hit ? hit[1] : "🍽️";
  }
  function tint(cat) {
    let n = 0;
    for (const ch of cat) n = (n * 31 + ch.charCodeAt(0)) % 997;
    return TINTS[n % TINTS.length];
  }
  function tile(it, big) {
    const t = h("div", { class: "tile" + (big ? " big" : ""), style: `background:${tint(it.category)}`, "aria-hidden": "true" });
    if (it.image) t.append(h("img", { src: it.image, alt: "", loading: "lazy" }));
    else t.append(icon(it));
    return t;
  }

  // ---------- load ----------
  async function init() {
    const res = await fetch(API.menu);
    menu = await res.json();
    const saved = sessionStorage.getItem("cafe-order");
    if (saved && table) { showStatus(JSON.parse(saved)); return; }
    render();
    if (!table) askTable();
  }

  // ---------- main screen ----------
  function render() {
    stopPolling();
    const cats = [...new Set(menu.map((m) => m.category))];
    if (!activeCat || !cats.includes(activeCat)) activeCat = null;
    root.replaceChildren(
      h("header", { class: "hero" },
        h("div", { class: "hero-inner" },
          h("h1", {}, root.dataset.cafe),
          h("p", {}, "Pick what you like, change it your way. We’ll bring it to your table."),
          h("button", { class: "table-tag", onclick: askTable, "aria-label": "Change table" },
            table ? `Table ${table} · change` : "Pick your table"))),
      h("nav", { class: "tabs", "aria-label": "Menu sections" },
        h("button", { "aria-pressed": activeCat === null, onclick: () => { activeCat = null; render(); } }, "All"),
        cats.map((c) => h("button", { "aria-pressed": activeCat === c, onclick: () => { activeCat = c; render(); } }, c))),
      h("main", {},
        cats.filter((c) => !activeCat || c === activeCat).map((c) => [
          h("h2", { class: "cat" }, c),
          menu.filter((m) => m.category === c).map(itemRow),
        ])),
      cartBar());
  }

  function itemRow(it) {
    const sold = !it.available;
    return h("button", { class: "item" + (sold ? " soldout" : ""), disabled: sold, onclick: () => openItem(it) },
      tile(it),
      h("div", {}, h("h3", {}, it.name), h("p", {}, sold ? "Sold out today" : it.description)),
      h("div", { class: "side" }, h("div", { class: "price" }, money(it.price)),
        sold ? null : h("span", { class: "add", "aria-hidden": "true" }, "+")));
  }

  function cartBar() {
    const count = cart.reduce((n, l) => n + l.qty, 0);
    if (!count) return h("div");
    const total = cart.reduce((n, l) => n + l.unit * l.qty, 0);
    return h("div", { class: "cartbar" },
      h("button", { class: "btn", onclick: openCart },
        h("span", {}, `View order (${count})`), h("span", {}, money(total))));
  }

  // ---------- sheets ----------
  function openSheet(...content) {
    closeSheet();
    const scrim = h("div", { class: "scrim", id: "scrim", onclick: (e) => { if (e.target === scrim) closeSheet(); } },
      h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, content));
    document.body.append(scrim);
    document.body.style.overflow = "hidden";
    return scrim;
  }
  function closeSheet() {
    const s = $("#scrim");
    if (s) s.remove();
    document.body.style.overflow = "";
  }

  function askTable() {
    const sel = h("select", { class: "field", "aria-label": "Table number" },
      Array.from({ length: TABLES }, (_, i) => h("option", { value: i + 1, selected: table === i + 1 }, "Table " + (i + 1))));
    openSheet(
      h("h2", {}, "Which table are you at?"),
      h("p", { class: "sub" }, "The number is on the card on your table."),
      h("div", { class: "group" }, sel),
      h("div", { class: "foot" },
        h("button", { class: "btn", onclick: () => { table = Number(sel.value); closeSheet(); render(); } }, "Confirm table")));
  }

  function openItem(it, existingIndex = null) {
    const prev = existingIndex != null ? cart[existingIndex] : null;
    const picked = new Set(prev ? prev.optionIds : it.groups.flatMap((g) => g.options.filter((o) => o.is_default).map((o) => o.id)));
    let qty = prev ? prev.qty : 1;
    const noteEl = h("input", { class: "field", maxlength: 200, placeholder: "e.g. less ice, extra hot", value: prev ? prev.note : "" });
    const errEl = h("p", { class: "err", hidden: true });
    const addBtn = h("button", { class: "btn" });
    const qtyOut = h("output", {}, String(qty));

    const unitPrice = () => it.price + it.groups.flatMap((g) => g.options).filter((o) => picked.has(o.id)).reduce((n, o) => n + o.price_delta, 0);
    const refresh = () => {
      addBtn.textContent = (prev ? "Update · " : "Add · ") + money(unitPrice() * qty);
      qtyOut.textContent = String(qty);
      chipEls.forEach(({ el, g, o }) => el.setAttribute("aria-pressed", picked.has(o.id)));
    };

    const chipEls = [];
    const groupEls = it.groups.map((g) =>
      h("div", { class: "group" },
        h("h4", {}, g.name, " ", h("small", {}, g.required ? "Choose one" : g.kind === "multi" ? "Optional, pick any" : "Optional")),
        h("div", { class: "chips" }, g.options.map((o) => {
          const el = h("button", { class: "chip", type: "button", onclick: () => {
            if (g.kind === "single") {
              if (picked.has(o.id) && !g.required) picked.delete(o.id);
              else { g.options.forEach((x) => picked.delete(x.id)); picked.add(o.id); }
            } else { picked.has(o.id) ? picked.delete(o.id) : picked.add(o.id); }
            refresh();
          } }, o.name, o.price_delta ? h("em", {}, "+" + money(o.price_delta)) : null);
          chipEls.push({ el, g, o });
          return el;
        }))));

    addBtn.addEventListener("click", () => {
      for (const g of it.groups) {
        if (g.required && !g.options.some((o) => picked.has(o.id))) {
          errEl.textContent = `Choose a ${g.name.toLowerCase()} first.`; errEl.hidden = false; return;
        }
      }
      const optionIds = [...picked];
      const choices = it.groups.flatMap((g) => g.options.filter((o) => picked.has(o.id)).map((o) => `${g.name}: ${o.name}`));
      const line = { item: it, qty, optionIds, choices, note: noteEl.value.trim(), unit: unitPrice() };
      if (existingIndex != null) cart[existingIndex] = line; else cart.push(line);
      closeSheet(); render();
    });

    openSheet(
      h("div", { class: "sheet-head" }, tile(it, true),
        h("div", {}, h("h2", {}, it.name), h("p", { class: "sub" }, it.description))),
      groupEls,
      h("div", { class: "group" }, h("h4", {}, "Anything else?"), noteEl),
      h("div", { class: "group row" }, h("h4", {}, "Quantity"),
        h("div", { class: "stepper" },
          h("button", { "aria-label": "Fewer", onclick: () => { qty = Math.max(1, qty - 1); refresh(); } }, "−"),
          qtyOut,
          h("button", { "aria-label": "More", onclick: () => { qty = Math.min(20, qty + 1); refresh(); } }, "+"))),
      errEl,
      h("div", { class: "foot" }, h("button", { class: "btn ghost", onclick: closeSheet }, "Cancel"), addBtn));
    refresh();
  }

  function openCart() {
    const orderNote = h("input", { class: "field", maxlength: 300, placeholder: "Note for the kitchen (optional)" });
    const errEl = h("p", { class: "err", hidden: true });
    const total = cart.reduce((n, l) => n + l.unit * l.qty, 0);
    const placeBtn = h("button", { class: "btn" }, "Place order · " + money(total));

    placeBtn.addEventListener("click", async () => {
      if (!table) { closeSheet(); askTable(); return; }
      placeBtn.disabled = true;
      errEl.hidden = true;
      try {
        const res = await fetch(API.orders, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            table, note: orderNote.value.trim(),
            items: cart.map((l) => ({ item_id: l.item.id, qty: l.qty, option_ids: l.optionIds, note: l.note })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Couldn’t place the order.");
        cart = [];
        const info = { id: data.id, total: data.total };
        sessionStorage.setItem("cafe-order", JSON.stringify(info));
        closeSheet();
        showStatus(info);
      } catch (e) {
        errEl.textContent = e.message; errEl.hidden = false; placeBtn.disabled = false;
      }
    });

    openSheet(
      h("h2", {}, "Your order"),
      h("p", { class: "sub" }, table ? "Table " + table : "No table chosen yet"),
      cart.map((l, i) =>
        h("div", { class: "line" },
          h("div", { class: "row" }, h("strong", {}, `${l.qty} × ${l.item.name}`), h("span", {}, money(l.unit * l.qty))),
          l.choices.length ? h("div", { class: "meta" }, l.choices.join(", ")) : null,
          l.note ? h("div", { class: "meta" }, "Note: " + l.note) : null,
          h("div", { class: "row", style: "margin-top:6px" },
            h("button", { class: "linkbtn", style: "color:var(--ink)", onclick: () => { closeSheet(); openItem(l.item, i); } }, "Change"),
            h("button", { class: "linkbtn", onclick: () => { cart.splice(i, 1); closeSheet(); render(); if (cart.length) openCart(); } }, "Remove")))),
      h("div", { class: "group" }, orderNote),
      errEl,
      h("div", { class: "foot" }, h("button", { class: "btn ghost", onclick: closeSheet }, "Keep browsing"), placeBtn));
  }

  // ---------- live status ----------
  const STEPS = [["new", "Order received"], ["preparing", "Being prepared"], ["ready", "Ready — we’re bringing it over"], ["served", "Served. Enjoy!"]];

  const STATUS_ICON = { new: "🧾", preparing: "🫖", ready: "🛎️", served: "😊" };

  function showStatus(info) {
    stopPolling();
    const paint = (status) => {
      if (status === "cancelled") {
        root.replaceChildren(h("main", {}, h("h1", { style: "margin-top:40px" }, "Order cancelled"),
          h("p", {}, "The kitchen couldn’t make this order. Please ask a member of staff."),
          h("button", { class: "btn", onclick: newOrder }, "Start a new order")));
        return;
      }
      const idx = STEPS.findIndex((s) => s[0] === status);
      root.replaceChildren(h("main", {},
        h("div", { class: "statushead" },
          h("div", { class: "tile big", style: "background:var(--mint)", "aria-hidden": "true" }, STATUS_ICON[status] || "🧾"),
          h("h1", {}, "Order #" + info.id)),
        h("p", { class: "sub", style: "color:var(--ink-soft)" }, `${money(info.total)} · pay at the counter`),
        h("ul", { class: "track" }, STEPS.map((s, i) =>
          h("li", { class: i < idx ? "done" : i === idx ? (status === "served" ? "done" : "now") : "" }, h("span", { class: "dot" }), s[1]))),
        status === "served" ? h("button", { class: "btn", onclick: newOrder }, "Order something else") : h("p", { style: "color:var(--ink-soft)" }, "This page updates by itself.")));
    };
    const tick = async () => {
      try {
        const res = await fetch("/api/orders/" + info.id);
        if (res.status === 404) { newOrder(); return; }
        const data = await res.json();
        paint(data.status);
        if (data.status === "served" || data.status === "cancelled") stopPolling();
      } catch (_) { /* offline for a moment: keep trying */ }
    };
    tick();
    pollTimer = setInterval(tick, 4000);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function newOrder() { sessionStorage.removeItem("cafe-order"); render(); }

  init();
})();
