(() => {
  const board = document.getElementById("board");
  const empty = document.getElementById("empty");
  const errorBanner = document.getElementById("kitchenError");

  const newOrdersBox = document.getElementById("newOrders");
  const preparingBox = document.getElementById("preparingOrders");
  const readyBox = document.getElementById("readyOrders");

  const newCount = document.getElementById("newCount");
  const preparingCount = document.getElementById("preparingCount");
  const readyCount = document.getElementById("readyCount");

  const newSummary = document.getElementById("newSummary");
  const preparingSummary = document.getElementById("preparingSummary");
  const readySummary = document.getElementById("readySummary");

  const cafeSlug = board?.dataset.cafeSlug;
  let pendingCancelId = null;
  let knownIds = new Set();
  let first = true;
  let loading = false;

  function showBanner(msg) {
    if (!errorBanner) return;
    errorBanner.textContent = msg;
    errorBanner.style.display = msg ? "block" : "none";
  }

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") {
        el.className = v;
      } else if (k.startsWith("on")) {
        el.addEventListener(k.slice(2), v);
      } else if (v != null && v !== false) {
        el.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid != null && kid !== false) {
        el.append(kid.nodeType ? kid : document.createTextNode(kid));
      }
    }
    return el;
  }

  const NEXT = {
    new: ["preparing", "Accept & Prepare"],
    preparing: ["ready", "Mark Ready"],
    ready: ["served", "Mark Served"]
  };

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      osc.frequency.value = 880;
      osc.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } catch (_) {}
  }

  async function setStatus(id, status) {
    showBanner("");
    try {
      const res = await fetch(
        `/api/cafe/${encodeURIComponent(cafeSlug)}/kitchen/orders/${id}/status`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status })
        }
      );

      if (res.status === 401 || res.status === 403) {
        location.href = `/cafe/${encodeURIComponent(cafeSlug)}/staff/login`;
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showBanner(data.error || "Could not update order status.");
        return;
      }
      pendingCancelId = null;
      await load();
    } catch (err) {
      console.error("Status update error:", err);
      showBanner("Connection error while updating order status.");
    }
  }

  function ticket(o) {
    const time = new Date(o.created_at).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
    const next = NEXT[o.status];
    const isConfirmingCancel = pendingCancelId === o.id;

    return h(
      "article",
      { class: "ticket " + o.status },
      h(
        "header",
        {},
        h("strong", {}, "Table " + o.table),
        h("span", {}, `${o.order_number || "#" + o.id} · ${time}`)
      ),
      o.note ? h("div", { class: "ordernote" }, "Note: " + o.note) : null,
      h(
        "ul",
        {},
        o.items.map((item) =>
          h(
            "li",
            {},
            h("span", { class: "qty" }, item.qty + "×"),
            item.name
          )
        )
      ),
      h(
        "div",
        { class: "acts" },
        next
          ? h("button", { onclick: () => setStatus(o.id, next[0]) }, next[1])
          : null,
        o.status === "new"
          ? h(
              "button",
              {
                class: "ghost",
                onclick: () => {
                  if (isConfirmingCancel) {
                    setStatus(o.id, "cancelled");
                  } else {
                    pendingCancelId = o.id;
                    load();
                  }
                }
              },
              isConfirmingCancel ? "Confirm Cancel" : "Cancel"
            )
          : null
      )
    );
  }

  function renderColumn(container, ordersList) {
    if (!ordersList.length) {
      container.replaceChildren(h("div", { class: "empty-column" }, "No orders in column"));
      return;
    }
    container.replaceChildren(...ordersList.map(ticket));
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      if (!cafeSlug) throw new Error("Missing café slug.");
      const res = await fetch(`/api/cafe/${encodeURIComponent(cafeSlug)}/kitchen/orders`);
      if (res.status === 401 || res.status === 403) {
        location.href = `/cafe/${encodeURIComponent(cafeSlug)}/staff/login`;
        return;
      }
      if (!res.ok) throw new Error("Unable to load orders");

      const ordersList = await res.json();
      const fresh = ordersList.filter((o) => !knownIds.has(o.id) && o.status === "new");
      if (!first && fresh.length) beep();
      knownIds = new Set(ordersList.map((o) => o.id));
      first = false;

      const newList = ordersList.filter((o) => o.status === "new");
      const preparingList = ordersList.filter((o) => o.status === "preparing");
      const readyList = ordersList.filter((o) => o.status === "ready");

      renderColumn(newOrdersBox, newList);
      renderColumn(preparingBox, preparingList);
      renderColumn(readyBox, readyList);

      newCount.textContent = newList.length;
      preparingCount.textContent = preparingList.length;
      readyCount.textContent = readyList.length;

      newSummary.textContent = newList.length;
      preparingSummary.textContent = preparingList.length;
      readySummary.textContent = readyList.length;

      empty.hidden = ordersList.length > 0;
      document.title = (newList.length ? `(${newList.length}) ` : "") + "DINELI Kitchen";
    } catch (err) {
      console.error("Kitchen error:", err);
    } finally {
      loading = false;
    }
  }

  load();
  setInterval(load, 4000);
})();
