// Order tracking page: look up an order, then review what was delivered.
(() => {
  const form = document.querySelector("#track-form");
  const out = document.querySelector("#track-result");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const post = async (url, body) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  };
  const ref = new URLSearchParams(location.search).get("ref");
  if (ref) form.reference.value = ref;
  let found = null;

  function show(o) {
    const steps = ["received", "processing", "shipped", "delivered"];
    const at = steps.indexOf(o.status);
    const review = (i) => i.reviewed ? `<p>Thank you, your review was received.</p>` : `<details><summary>Review this laptop</summary>
      <form class="ppk-track" data-review="${esc(i.productId)}">
        <label class="ppk-label">Your name (shown publicly)<input class="ppk-field" name="name" required maxlength="60"></label>
        <label class="ppk-label">Rating<select class="ppk-field" name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} out of 5</option>`).join("")}</select></label>
        <label class="ppk-label">Your review<textarea class="ppk-field" name="text" required minlength="10" maxlength="800" rows="4"></textarea></label>
        <button class="ppk-btn ppk-btn-primary">Send review</button><p role="status"></p></form></details>`;
    out.innerHTML = `<div class="ppk-track-card"><h2>Order ${esc(o.reference)}</h2>
      ${o.status === "cancelled" ? `<p><b>This order was cancelled.</b> Contact us if you did not expect this.</p>`
        : `<ol class="ppk-steps">${steps.map((s, i) => `<li class="${i <= at ? "done" : ""}">${s[0].toUpperCase() + s.slice(1)}</li>`).join("")}</ol>`}
      <p>Payment: <b>${esc(o.paymentStatus)}</b> · Total: <b>KES ${Number(o.total).toLocaleString("en-KE")}</b>${o.county ? ` · Delivering to ${esc(o.county)}` : ""}</p>
      ${o.items.map((i) => `<div class="ppk-track-item"><b>${esc(i.name)}</b> × ${i.quantity}${o.status === "delivered" ? review(i) : ""}</div>`).join("")}</div>`;
  }

  document.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const data = Object.fromEntries(new FormData(f));
    const button = f.querySelector("button");
    button.disabled = true;
    try {
      if (f === form) {
        found = data;
        show(await post("/api/order-status", data));
      } else {
        await post("/api/reviews", { ...data, ...found, name: data.name, productId: f.dataset.review });
        f.innerHTML = "<p>Thank you. Your review will appear once we have checked it.</p>";
      }
    } catch (err) {
      if (f === form) out.innerHTML = `<p class="ppk-track-card">${esc(err.message)}</p>`;
      else f.querySelector("[role=status]").textContent = err.message;
    }
    button.disabled = false;
  });
})();
