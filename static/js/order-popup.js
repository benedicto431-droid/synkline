// "Track order" pop-up: opens from any [data-track] button. data-track may hold an order reference.
(() => {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n) => `KES ${Number(n).toLocaleString("en-KE")}`;
  const STEPS = [["received", "Received"], ["processing", "Preparing"], ["shipped", "On the way"], ["delivered", "Delivered"]];
  const METHODS = { mpesa: "M-Pesa", offline: "Bank transfer or arranged", cod: "Payment on delivery" };
  const SAYS = {
    received: "We have your order.", processing: "We are preparing your laptop.",
    shipped: "Your laptop is on the way. Keep your phone close.", delivered: "Your laptop has been delivered. Enjoy it!",
    cancelled: "This order was cancelled. Message us if you did not expect this.",
  };
  let dialog, shown = null;

  const saved = () => { try { return localStorage.getItem("synkline-last-order-reference") || ""; } catch { return ""; } };

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "ppk-finder ppk-trackpop";
    dialog.setAttribute("aria-label", "Track your order");
    dialog.innerHTML = `<button type="button" class="ppk-finder-close" data-close aria-label="Close">×</button>
      <h2>Track your order</h2>
      <form class="ppk-trackpop-form"><input class="ppk-field" name="reference" required placeholder="Order reference or phone number" aria-label="Order reference or phone number" autocapitalize="characters" autocomplete="off"><button class="ppk-btn ppk-btn-primary">Track</button></form>
      <small class="ppk-trackpop-hint">Use your order reference (SK-…) or the phone number on the order.</small>
      <div data-result aria-live="polite"></div>`;
    document.body.appendChild(dialog);
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog || e.target.closest("[data-close]")) dialog.close();
      else if (e.target.closest("[data-refresh]")) look(shown);
      else if (e.target.closest("[data-copy]")) {
        const button = e.target.closest("[data-copy]");
        navigator.clipboard?.writeText(button.dataset.copy).then(() => (button.textContent = "Copied"));
      }
    });
    dialog.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopPropagation();
      look(e.target.reference.value);
    });
  }

  function draw(o) {
    const at = STEPS.findIndex(([s]) => s === o.status);
    const cancelled = o.status === "cancelled";
    const paid = o.paymentStatus === "paid";
    const payLabel = paid ? "Paid" : o.paymentStatus === "pending" || o.paymentStatus === "starting" ? "Payment being confirmed"
      : o.paymentMethod === "cod" ? "Pay on delivery" : "Not yet paid";
    const contact = o.whatsapp ? `https://wa.me/${encodeURIComponent(o.whatsapp)}?text=${encodeURIComponent(`Hi, I'm asking about my order ${o.reference}.`)}` : "";
    return `<div class="ppk-trackpop-head"><div><b>${esc(o.reference)}</b> ${o.masked ? "" : `<button type="button" class="ppk-btn ppk-btn-sm" data-copy="${esc(o.reference)}">Copy</button>`}
        <small>Ordered ${esc(new Date(o.createdAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" }))}</small></div>
        <span class="ppk-pill ${cancelled ? "bad" : paid ? "good" : "wait"}">${esc(cancelled ? "Cancelled" : payLabel)}</span></div>
      <p class="ppk-trackpop-say">${esc(SAYS[o.status] || "")}</p>
      ${cancelled ? "" : `<ol class="ppk-steps">${STEPS.map(([, label], i) => `<li class="${i <= at ? "done" : ""}" ${i === at ? 'aria-current="step"' : ""}>${label}</li>`).join("")}</ol>`}
      ${o.items.map((i) => `<div class="ppk-trackpop-item">${i.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}" onerror="this.style.visibility='hidden'">` : `<span></span>`}
          <div><a href="/product/${encodeURIComponent(i.productId)}">${esc(i.name)}</a><small>Quantity ${i.quantity}${i.warranty ? ` · Warranty: ${esc(i.warranty)}` : ""}</small></div>
          <b>${i.unitPrice == null ? "" : money(i.unitPrice * i.quantity)}</b></div>`).join("")}
      <dl class="ppk-trackpop-money">
        ${o.county ? `<dt>Delivery to ${esc(o.county)}${o.deliveryTime ? ` (usually ${esc(o.deliveryTime)})` : ""}</dt><dd>${o.deliveryFee ? money(o.deliveryFee) : "Free"}</dd>` : ""}
        <dt>Order total</dt><dd>${money(o.total)}</dd>
        <dt>Amount paid</dt><dd>${money(o.amountPaid)}</dd>
        <dt class="due">${o.paymentMethod === "cod" && !paid ? "To pay on delivery" : "Balance"}</dt><dd class="due">${money(cancelled ? 0 : o.total - o.amountPaid)}</dd>
        <dt>Payment method</dt><dd>${esc(METHODS[o.paymentMethod] || o.paymentMethod)}</dd>
      </dl>
      <div class="ppk-trackpop-actions">
        <button type="button" class="ppk-btn" data-refresh>Refresh</button>
        ${paid && !o.masked ? `<a class="ppk-btn" href="/api/orders/${encodeURIComponent(o.reference)}/receipt" target="_blank" rel="noopener">Download receipt</a>` : ""}
        ${o.status === "delivered" ? `<a class="ppk-btn" href="/track${o.masked ? "" : `?ref=${encodeURIComponent(o.reference)}`}">Write a review</a>` : ""}
        ${contact ? `<a class="ppk-btn ppk-btn-wa" href="${esc(contact)}" target="_blank" rel="noopener">Ask on WhatsApp</a>` : ""}
      </div>
      ${o.masked && paid ? `<p class="ppk-trackpop-hint">To download your receipt, track with your order reference.</p>` : ""}`;
  }

  // A phone search can match several orders: show the newest, fold the others away.
  function drawAll(orders) {
    return orders.map((o, i) => i === 0 ? draw(o)
      : `<details class="ppk-trackpop-more"><summary>Earlier order ${esc(o.reference)} · ${money(o.total)}</summary>${draw(o)}</details>`).join("");
  }

  async function look(value) {
    const out = dialog.querySelector("[data-result]");
    let reference = String(value || "").trim().toUpperCase().replace(/\s/g, "");
    if (!reference) return;
    const number = reference.replace(/[-()]/g, "");
    const isPhone = /^(\+?254|0)?[17]\d{8}$/.test(number);
    if (!isPhone && /^[A-F0-9]{12}$/.test(reference)) reference = `SK-${reference}`;
    out.innerHTML = "<p>Checking…</p>";
    try {
      const res = await fetch("/api/order-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(isPhone ? { phone: number } : { reference }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not check the order. Please try again.");
      shown = isPhone ? number : data.reference;
      out.innerHTML = data.orders ? drawAll(data.orders) : draw(data);
    } catch (err) {
      out.innerHTML = `<p class="ppk-trackpop-say">${esc(err.message)}</p>`;
    }
  }

  function open(reference) {
    if (!dialog) build();
    const value = reference || saved();
    dialog.querySelector("[name=reference]").value = value;
    dialog.querySelector("[data-result]").innerHTML = "";
    if (!dialog.open) dialog.showModal();
    if (value) look(value);
  }

  window.ppkTrack = open;
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-track]");
    if (button) { e.preventDefault(); open(button.dataset.track); }
  });
  if (location.hash === "#track-order") open("");
})();
