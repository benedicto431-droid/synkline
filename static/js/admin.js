(() => {
  "use strict";
  const root = document.querySelector("#admin");
  const STORE = document.body.dataset.store;
  const STATUSES = ["received", "processing", "shipped", "delivered", "cancelled"];
  const TABS = [
    ["dashboard", "📊 Dashboard"], ["orders", "🧾 Orders"], ["products", "📦 Products"],
    ["categories", "🗂️ Categories"], ["brands", "🏷️ Brands"], ["customers", "👥 Customers"],
    ["analytics", "📈 Visitors"], ["videos", "🎬 Videos"], ["reviews", "⭐ Reviews"], ["guides", "📚 Guides"], ["website", "🎨 Website"],
    ["problems", "⚠️ Problems"], ["settings", "⚙️ Settings"],
  ];
  const state = { tab: location.hash.slice(1) || "dashboard", days: 30, data: {}, q: "", badges: {} };

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (v) => "KES " + Math.round(Number(v || 0)).toLocaleString("en-KE");
  const when = (v) => (v ? new Date(v).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" }) : "");
  const tag = (v) => `<span class="tag ${esc(v)}">${esc(v)}</span>`;
  const $ = (s, el = document) => el.querySelector(s);

  let toastTimer;
  function toast(message, bad) {
    const dialog = $("dialog[open]");
    if (dialog && bad) { $(".note", dialog).textContent = message; dialog.scrollTop = 0; return; }
    $("#toast").innerHTML = `<p class="${bad ? "bad" : ""}">${esc(message)}</p>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("#toast").innerHTML = ""), 4000);
  }

  async function api(path, method = "GET", body) {
    const form = body instanceof FormData;
    const res = await fetch(path, {
      method, credentials: "same-origin",
      headers: body && !form ? { "Content-Type": "application/json" } : {},
      body: body ? (form ? body : JSON.stringify(body)) : undefined,
    });
    const json = await res.json().catch(() => null);
    if (res.status === 401 && !path.endsWith("/login")) { showLogin(); }
    if (!res.ok) throw new Error(json?.error || (res.status === 413 ? "That file is too large." : `Request failed (${res.status})`));
    return json;
  }

  async function upload(file) {
    const fd = new FormData();
    fd.append("image", file);
    return (await api("/api/admin/images", "POST", fd)).url;
  }

  // ---------- login ----------
  function showLogin(error = "") {
    root.innerHTML = `<div class="login"><div class="card">
      <h1>${esc(STORE)}</h1><p class="muted">Administrator sign in</p>
      <form data-form="login">
        <label>Username<input name="username" autocomplete="username" required autofocus></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <p class="error">${esc(error)}</p>
        <button class="btn primary">Sign in</button>
      </form><p style="text-align:center;margin-top:12px"><button class="btn" data-act="forgot">Forgot password?</button></p></div><p style="text-align:center"><a href="/">← Back to the store</a></p></div>`;
  }

  function showForgot(message = "") {
    root.innerHTML = `<div class="login"><div class="card"><h1>Reset password</h1><p class="muted">We email a link to the recovery address.</p>
      <form data-form="forgot"><label>Recovery email<input type="email" name="email" required></label><p class="muted" style="margin-top:10px">${esc(message)}</p><button class="btn primary">Send reset link</button></form></div>
      <p style="text-align:center"><a href="/admin">← Back to sign in</a></p></div>`;
  }
  const resetToken = location.hash.startsWith("#reset=") ? location.hash.slice(7) : "";
  function showReset(error = "") {
    root.innerHTML = `<div class="login"><div class="card"><h1>Choose a new password</h1>
      <form data-form="reset"><label>New password (12+ characters)<input type="password" name="next" minlength="12" required autocomplete="new-password"></label><p class="error">${esc(error)}</p><button class="btn primary">Save password</button></form></div></div>`;
  }

  // ---------- shell ----------
  function shell(body, tools = "") {
    const label = TABS.find((t) => t[0] === state.tab)[1];
    root.innerHTML = `<div class="shell">
      <nav class="side"><strong>${esc(STORE)}</strong>
        ${TABS.map(([id, name]) => `<button data-tab="${id}" class="${id === state.tab ? "on" : ""}"><span>${name}</span>${state.badges[id] ? `<span class="pill">${state.badges[id]}</span>` : ""}</button>`).join("")}
        <span class="sep"></span>
        <a href="/" target="_blank" rel="noopener">🛍️ View store</a>
        <button data-act="logout">↩️ Sign out</button>
      </nav>
      <main><div class="head"><div class="tools"><button class="btn menu" data-act="menu" aria-label="Menu">☰</button><h1>${label}</h1></div><div class="tools">${tools}</div></div>${body}</main>
    </div><dialog></dialog>`;
  }

  const table = (heads, rows, empty) => rows.length
    ? `<div class="card scroll"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : `<div class="card empty">${empty}</div>`;

  function chart(title, labels, values, format = String) {
    const max = Math.max(1, ...values);
    return `<div class="card"><h2>${title}</h2><div class="muted">Peak: ${format(Math.max(0, ...values))} per day</div>
      <div class="chart">${values.map((v, i) => `<i title="${labels[i]}: ${format(v)}"><b style="height:${(v / max) * 100}%"></b></i>`).join("")}</div>
      <div class="axis"><span>${labels[0]}</span><span>${labels.at(-1)}</span></div></div>`;
  }
  function bars(title, rows, format = String) {
    const max = Math.max(1, ...rows.map((r) => r.value));
    return `<div class="card"><h2>${title}</h2>${rows.length ? rows.map((r) => `<div class="bar"><div><span>${esc(r.name)}</span><b>${format(r.value)}</b></div><u style="width:${(r.value / max) * 100}%"></u></div>`).join("") : `<p class="empty">No data yet.</p>`}</div>`;
  }
  const stat = (label, value) => `<div class="stat"><span>${label}</span><b>${value}</b></div>`;
  const rangePicker = () => `<select data-change="days" aria-label="Period">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === state.days ? "selected" : ""}>Last ${d} days</option>`).join("")}</select>`;
  const search = () => `<input type="search" placeholder="Search…" data-input="search" value="${esc(state.q)}">`;
  const matches = (item) => !state.q || JSON.stringify(item).toLowerCase().includes(state.q.toLowerCase());

  const device = (p) => [p.device, p.model].filter(Boolean).join(" · ") || "Unknown";
  const EVENT = { view: "Viewed", search: "Searched", cart: "Added to cart", whatsapp: "Clicked WhatsApp", order: "Placed order" };

  async function journey(id) {
    const p = await api(`/api/admin/visitors/${id}`);
    const info = [["Device", device(p)], ["System", p.os], ["Browser", p.browser], ["Screen", p.screen], ["Language", p.language],
      ["Network address (shortened)", p.ip], ["Came from", p.source || "Direct or unknown"], ["First seen", when(p.firstSeen)], ["Last seen", when(p.lastSeen)], ["Visits", p.visits]];
    modal(p.customer ? esc(p.customer.name) : `Visitor ${esc(id.slice(0, 6))}`, `${p.customer ? `<p>${esc(p.customer.phone)} · ${esc(p.customer.email)}<br>Orders: ${esc(p.orders.join(", "))}</p><br>` : ""}
      <table>${info.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v || "Unknown")}</td></tr>`).join("")}</table><br><h2>Journey (newest first)</h2>
      <table>${p.events.reverse().map((e) => `<tr><td class="muted">${when(e.at)}</td><td><b>${EVENT[e.kind]}</b> ${esc(e.kind === "view" ? e.page : e.detail || e.page)}</td></tr>`).join("")}</table><br>
      <button class="btn danger" data-act="forget" data-id="${esc(id)}">Delete this visitor's history</button>`);
  }

  function deleteOrder(reference) {
    const o = state.data.orders.find((x) => x.reference === reference);
    const notSent = ["received", "processing"].includes(o.status);
    modal(`Delete order ${esc(o.reference)}?`, `<p>${esc(o.name)} · ${money(o.total)} · ${esc(o.paymentStatus)}</p><br>
      <p>This cannot be undone.${o.paymentStatus === "paid" ? " <b>This order is paid: deleting it removes it from your sales totals.</b>" : ""}</p><br>
      ${o.status === "cancelled" ? "" : `<label><input type="checkbox" id="restock" ${notSent && o.paymentStatus !== "paid" ? "checked" : ""}> Put the items back in stock</label><br><br>`}
      <button class="btn danger" data-act="confirm-delete-order" data-id="${esc(o.reference)}">Delete order</button>`);
  }

  // ---------- views ----------
  const views = {
    async dashboard() {
      const d = await api(`/api/admin/overview?days=${state.days}`);
      state.badges = { orders: d.newOrders, problems: d.openProblems };
      return [`${state.temporaryStorage ? `<div class="card"><p class="warn"><b>Your data is not saved permanently.</b> Do not add products yet: the next redeploy or restart erases them. Set up the free database first (see the README).</p></div>` : ""}<div class="stats">${stat("Sales (paid)", money(d.sales.revenue))}${stat("Orders", d.sales.orders)}${stat("Awaiting payment", money(d.sales.awaiting))}${stat("Average paid order", money(d.sales.averageOrder))}${stat("Visitors", d.traffic.visitors)}${stat("Open problems", d.openProblems)}</div>
        ${chart("Sales per day", d.labels, d.sales.byDay, money)}
        <div class="grid">${bars("Best sellers (units)", d.sales.topProducts.map((p) => ({ name: p.name, value: p.units })))}
        ${bars("Sales by payment method", d.sales.byMethod, money)}
        ${bars("Low stock (3 or fewer left)", d.lowStock.map((p) => ({ name: p.name, value: p.stock })))}</div>`, rangePicker()];
    },
    async analytics() {
      const [d, v] = await Promise.all([api(`/api/admin/overview?days=${state.days}`), api(`/api/admin/visitors?days=${state.days}`)]);
      const t = d.traffic;
      return [`<div class="stats">${stat("Visitors", t.visitors)}${stat("Page views", t.views)}${stat("Views per visitor", t.visitors ? (t.views / t.visitors).toFixed(1) : 0)}${stat("Orders per 100 visitors", t.visitors ? ((d.sales.orders / t.visitors) * 100).toFixed(1) : 0)}</div>
        <div class="grid">${chart("Visitors per day", d.labels, t.visitorsByDay)}${chart("Page views per day", d.labels, t.viewsByDay)}
        ${bars("Most viewed laptops", t.topProducts.map((p) => ({ name: p.name, value: p.views })))}${bars("Top pages", t.topPages)}
        ${bars("Devices", t.devices)}${bars("Where visitors came from", t.referrers)}</div>
        <h2>Visitors</h2>
        <div class="stats">${stat("On the site now", v.online)}${stat("Came back again", v.returning)}${stat("Added to cart", v.cartAdds)}${stat("WhatsApp clicks", v.whatsappClicks)}</div>
        <div class="grid">${bars("Browsers", v.browsers)}${bars("Phone and computer systems", v.systems)}${bars("What people searched for", v.searches)}</div>
        ${search()}
        ${table(["Visitor", "Last seen", "Device", "Came from", "Visits / pages", ""], v.visitors.map((p) => `<tr><td>${p.customer ? `<b>${esc(p.customer.name)}</b><div class="muted">${esc(p.customer.phone)}</div>` : `Visitor ${esc(p.id.slice(0, 6))}`} ${p.online ? `<span class="tag paid">online</span>` : ""}</td>
          <td>${when(p.lastSeen)}<div class="muted">${esc(p.lastPage)}</div></td><td>${esc(device(p))}<div class="muted">${esc(p.os)} · ${esc(p.browser)}</div></td>
          <td>${esc(p.source || "Direct or unknown")}</td><td>${p.visits} / ${p.views}</td><td><button class="btn" data-act="journey" data-id="${esc(p.id)}">View journey</button></td></tr>`), "No visitors recorded yet.")}`, rangePicker()];
    },
    async orders() {
      state.data.orders = await api("/api/admin/orders");
      const rows = state.data.orders.filter(matches).map((o) => `<tr>
        <td><button class="btn" data-act="view-order" data-id="${esc(o.reference)}">${esc(o.reference)}</button><div class="muted">${when(o.createdAt)}</div></td>
        <td>${esc(o.name)}<div class="muted">${esc(o.phone)}</div></td><td>${money(o.total)}</td>
        <td>${tag(o.paymentStatus)} <span class="muted">${esc(o.paymentMethod)}</span>${o.paymentMethod !== "mpesa" ? `<br><button class="btn" data-act="pay" data-id="${esc(o.reference)}" data-next="${o.paymentStatus === "paid" ? "unpaid" : "paid"}">Mark ${o.paymentStatus === "paid" ? "unpaid" : "paid"}</button>` : ""}</td>
        <td><button class="btn danger" data-act="delete-order" data-id="${esc(o.reference)}" style="float:right">Delete</button><select data-change="status" data-id="${esc(o.reference)}">${STATUSES.map((s) => `<option ${s === o.status ? "selected" : ""}>${s}</option>`).join("")}</select></td></tr>`);
      return [table(["Order", "Customer", "Total", "Payment", "Status"], rows, "No orders found."), `${search()}<button class="btn" data-act="csv">⬇ Export CSV</button>`];
    },
    async products() {
      const [products, categories, brands] = await Promise.all(["products", "categories", "brands"].map((n) => api(`/api/admin/${n}`)));
      Object.assign(state.data, { products, categories, brands, productVideos: await api("/api/admin/videos") });
      const rows = products.filter(matches).map((p) => `<tr><td><img src="${esc(p.images[0] || "")}" alt="">${esc(p.name)} ${p.featured ? "⭐" : ""}</td>
        <td>${esc(p.brand)}</td><td>${esc(p.category)}</td><td>${money(p.price)}</td><td>${p.stock <= 3 ? `<span class="tag failed">${p.stock}</span>` : p.stock}</td>
        <td><button class="btn" data-act="edit-product" data-id="${esc(p.id)}">Edit</button> <button class="btn danger" data-act="delete" data-url="/api/admin/products/${esc(p.id)}" data-name="${esc(p.name)}">Delete</button></td></tr>`);
      return [table(["Product", "Brand", "Category", "Price", "Stock", ""], rows, "No products found."), `${search()}<button class="btn primary" data-act="edit-product">+ Add product</button>`];
    },
    categories: () => taxonomy("categories", "category"),
    brands: () => taxonomy("brands", "brand"),
    async customers() {
      const list = await api("/api/admin/customers");
      return [table(["Customer", "Contact", "Address", "Orders", "Paid total", "Last order"], list.filter(matches).map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}<div class="muted">${esc(c.email)}</div></td><td>${esc(c.address)}</td><td>${c.orders}</td><td>${money(c.spent)}</td><td>${when(c.lastOrder)}</td></tr>`), "Customers appear here after their first order."), search()];
    },
    async videos() {
      const [videos, products] = await Promise.all([api("/api/admin/videos"), api("/api/admin/products")]);
      Object.assign(state.data, { videos, products });
      return [videos.length ? `<div class="grid">${videos.map((v) => `<div class="card">${player(v.url)}<h2 style="margin-top:10px">${esc(v.title)}</h2><p class="muted">${esc(v.description)}</p><p>${v.published ? tag("paid").replace(">paid<", ">live<") : `<span class="tag">hidden</span>`}</p>
        <div class="tools"><button class="btn" data-act="toggle-video" data-id="${v.id}">${v.published ? "Hide" : "Publish"}</button><button class="btn danger" data-act="delete" data-url="/api/admin/videos/${v.id}" data-name="${esc(v.title)}">Delete</button></div></div>`).join("")}</div>` : `<div class="card empty">No videos yet. Videos you add appear on your home page.</div>`,
        `<button class="btn primary" data-act="new-video">+ Add video</button>`];
    },
    async reviews() {
      const list = await api("/api/admin/reviews");
      const rows = list.map((r) => `<tr><td>${esc(r.product || "Deleted product")}<div class="muted">${esc(r.order_ref)}</div></td><td><b>${esc(r.name)}</b> · ${r.rating}/5<div>${esc(r.text)}</div></td><td>${r.approved ? "Shown" : "Waiting"}</td>
        <td><button class="btn" data-act="review" data-id="${r.id}" data-next="${r.approved ? "" : 1}">${r.approved ? "Hide" : "Publish"}</button> <button class="btn danger" data-act="delete" data-url="/api/admin/reviews/${r.id}" data-name="this review">Delete</button></td></tr>`);
      return [table(["Laptop and order", "Review", "Status", ""], rows, "No reviews yet. Buyers can write one after you mark their order delivered."), ""];
    },
    async website() {
      const s = await api("/api/admin/site");
      state.data.site = s;
      const input = (key, label, cls = "", type = "text") => `<label class="${cls}">${label}<input type="${type}" name="${key}" value="${esc(s[key])}"></label>`;
      const area = (key, label) => `<label class="full">${label}<textarea name="${key}">${esc(s[key])}</textarea></label>`;
      const slides = [...s.heroSlides, ...Array(Math.max(0, 4 - s.heroSlides.length)).fill({})];
      const features = [...s.features, ...Array(Math.max(0, 4 - s.features.length)).fill({})];
      return [`<form data-form="site">
        <div class="card"><h2>Name and branding</h2><div class="form">${input("storeName", "Store name")}${input("tagline", "Tagline")}
          <label>Logo link<input name="logoUrl" value="${esc(s.logoUrl)}"></label><label>Upload logo<input type="file" accept="image/*" data-upload="logoUrl"></label>
          <label>Accent colour<input type="color" name="accentColor" value="${esc(s.accentColor)}"></label>${area("metaDescription", "Description shown on Google")}</div></div>
        <div class="card"><h2>Contacts and social media</h2><div class="form">${input("phone", "Phone")}${input("whatsapp", "WhatsApp number (e.g. 2547…)")}${input("email", "Email")}${input("location", "Location")}${input("tiktokUrl", "TikTok link")}${input("facebookUrl", "Facebook link")}${input("instagramUrl", "Instagram link")}${input("youtubeUrl", "YouTube link")}</div></div>
        <div class="card"><h2>Page text</h2><div class="form">${input("topbarText", "Top bar message", "full")}${input("announcement", "Announcement banner (leave empty to hide)", "full")}${input("aboutTitle", "About section title", "full")}${area("aboutText", "About section text")}${area("footerText", "Footer text")}</div></div>
        <div class="card"><h2>Home page headings and buttons</h2><p class="muted">Leave the help or “not sure” boxes empty to hide them.</p><div class="form">${input("seoTitle", "Home page title shown on Google", "full")}${input("categoryTitle", "Categories heading")}${input("productsTitle", "Laptop list heading")}${input("promoTitle", "“Not sure” box title")}${input("promoText", "“Not sure” box text")}${input("promoButton", "“Not sure” box button")}${input("helpTitle", "Help bubble title")}${input("helpText", "Help bubble text")}</div></div>
        <div class="card"><h2>Home page reading section</h2><p class="muted">You can type {store}, {location}, {phone} or {email} and the saved details appear. Leave a box empty to hide that part. In lists, put one item on each line and separate the parts with |</p><div class="form">${input("introTitle", "First heading", "full")}${area("introText", "First text")}${input("specsTitle", "Table heading", "full")}${area("specsTable", "Table: one row per line, first line is the header")}${input("checksTitle", "Checks heading", "full")}${area("checksText", "Checks: Title | Explanation")}${input("faqTitle", "Questions heading", "full")}${area("faqText", "Questions: Question | Answer")}${input("budgetTitle", "Budget links heading")}${input("brandsTitle", "Brand links heading")}${input("guidesTitle", "Guides heading")}</div></div>
        <div class="card"><h2>Contact page, privacy policy and opening hours</h2><p class="muted">Hours are Monday to Saturday and are told to Google.</p><div class="form">${area("contactText", "Contact page text")}${area("privacyText", "Privacy policy (## for headings, - for bullets)")}${input("openTime", "Opens (e.g. 08:00)")}${input("closeTime", "Closes (e.g. 18:00)")}</div></div>
        <div class="card"><h2>Payment on delivery</h2><div class="form"><label>Offer it at checkout<select name="codEnabled">${["yes", "no"].map((v) => `<option value="${v}" ${s.codEnabled === v ? "selected" : ""}>${v === "yes" ? "Yes" : "No"}</option>`).join("")}</select></label>${input("codNote", "Short note shown to buyers", "full")}</div></div>
        <div class="card"><h2>Delivery by county</h2><p class="muted">One county per line: County | fee in KES (0 for free) | delivery time. Buyers must pick one at checkout and the fee is added to their total. Leave empty to turn this off.</p><div class="form">${area("deliveryRates", "Counties, fees and times")}</div><button type="button" class="btn" data-act="counties">Fill in all 47 counties</button></div>
        <div class="card"><h2>Delivery, warranty and returns</h2><p class="muted">Shown at /terms. Use “## ” for headings and “- ” for bullets. Buyers and Google trust stores that state this clearly.</p><div class="form">${area("termsText", "Your policy")}</div></div>
        <div class="card"><h2>Google AdSense</h2><p class="muted">Ads stay off until you add your publisher ID.</p><div class="form">${input("adsenseClient", "Publisher ID (ca-pub-…)")}${input("adsenseSlot", "Display ad unit slot ID")}</div></div>
        <div class="card"><h2>Home page slides</h2><p class="muted">Clear a slide's title and image to remove it.</p>${slides.map((h, i) => `<div class="form" data-row="heroSlides" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <label>Slide ${i + 1} title<input data-field="title" value="${esc(h.title)}"></label><label>Small heading<input data-field="eyebrow" value="${esc(h.eyebrow)}"></label>
          <label class="full">Text<input data-field="text" value="${esc(h.text)}"></label><label>Button label<input data-field="cta" value="${esc(h.cta)}"></label>
          <label>Image link<input data-field="image" name="slide${i}" value="${esc(h.image)}"></label><label class="full">Or upload an image<input type="file" accept="image/*" data-upload="slide${i}"></label></div>`).join("")}</div>
        <div class="card"><h2>Highlights under the slides</h2>${features.map((f) => `<div class="form" data-row="features" style="margin-bottom:10px;grid-template-columns:70px 1fr 2fr"><label>Icon<input data-field="icon" value="${esc(f.icon)}"></label><label>Title<input data-field="title" value="${esc(f.title)}"></label><label>Text<input data-field="text" value="${esc(f.text)}"></label></div>`).join("")}</div>
        <button class="btn primary">Save website changes</button></form>`, ""];
    },
    async problems() {
      const list = await api("/api/admin/problems");
      state.badges.problems = list.filter((p) => !p.resolved).length;
      const names = { customer: "Customer report", browser: "Page error", payment: "Payment", checkout: "Checkout", server: "Server", search: "Nothing found", security: "Security" };
      return [table(["Type", "Problem", "Times", "Last seen", ""], list.filter(matches).map((p) => `<tr style="${p.resolved ? "opacity:.5" : ""}"><td><span class="tag">${names[p.kind] || esc(p.kind)}</span></td>
        <td>${esc(p.message)}<div class="muted">${esc(p.page)} · ${esc(p.device)}${p.contact ? ` · Contact: ${esc(p.contact)}` : ""}</div>${p.detail ? `<details class="muted"><summary>Details</summary>${esc(p.detail)}</details>` : ""}</td>
        <td>${p.count}</td><td>${when(p.last_seen)}</td><td><button class="btn" data-act="resolve" data-id="${p.id}" data-next="${p.resolved ? "" : "1"}">${p.resolved ? "Reopen" : "Resolve"}</button></td></tr>`), "No problems reported. 🎉"),
        `${search()}<button class="btn" data-act="clear-resolved">Clear resolved</button>`];
    },
    async guides() {
      state.data.guides = await api("/api/admin/guides");
      return [table(["Guide", "Status", ""], state.data.guides.map((g) => `<tr><td><b>${esc(g.title)}</b><div class="muted">/guides/${esc(g.slug)}</div></td><td>${g.published ? "Published" : "Draft"}</td><td><button class="btn" data-act="edit-guide" data-id="${g.id}">Edit</button> <button class="btn danger" data-act="delete" data-url="/api/admin/guides/${g.id}" data-name="${esc(g.title)}">Delete</button></td></tr>`), "No guides yet. Helpful articles bring visitors from Google."),
        `<button class="btn primary" data-act="edit-guide">+ Write guide</button>`];
    },
    async settings() {
      const [log, recovery] = await Promise.all([api("/api/admin/activity"), api("/api/admin/recovery")]);
      return [`<div class="grid"><form class="card" data-form="password"><h2>Change password</h2><label>Current password<input type="password" name="current" required autocomplete="current-password"></label><br><label>New password (12+ characters)<input type="password" name="next" minlength="12" required autocomplete="new-password"></label><br><button class="btn primary">Change password</button></form>
        <form class="card" data-form="recovery"><h2>Password recovery email</h2>${recovery.mailReady ? "" : `<p class="warn">Sending email is not set up on the server yet. See the README.</p>`}<label>Email<input type="email" name="email" required value="${esc(recovery.email)}"></label><br><label>Current password<input type="password" name="current" required autocomplete="current-password"></label><br><button class="btn primary">Save email</button></form>
        <div class="card"><h2>Backup</h2><p class="muted">Download a copy of products, orders, settings and analytics. Photos and videos are not included. The file holds customer details, so keep it private.</p><br><a class="btn" href="/api/admin/backup">⬇ Download backup</a></div></div>
        <h2>Recent admin activity</h2>${table(["When", "Action"], log.map((a) => `<tr><td>${when(a.at)}</td><td>${esc(a.action)}</td></tr>`), "Nothing yet.")}`, ""];
    },
  };

  async function taxonomy(plural, single) {
    state.data[plural] = await api(`/api/admin/${plural}`);
    const rows = state.data[plural].map((c) => `<tr><td><b>${esc(c.name)}</b></td>${plural === "categories" ? `<td>${c.products}</td>` : ""}<td>${c.sortOrder}</td><td>${c.active ? "Shown" : "Hidden"}</td>
      <td><button class="btn" data-act="edit-term" data-kind="${plural}" data-id="${c.id}">Edit</button> <button class="btn danger" data-act="delete" data-url="/api/admin/${plural}/${c.id}" data-name="${esc(c.name)}">Delete</button></td></tr>`);
    return [table(["Name", ...(plural === "categories" ? ["Products"] : []), "Order", "Visibility", ""], rows, `No ${plural} yet.`),
      `<button class="btn primary" data-act="edit-term" data-kind="${plural}">+ Add ${single}</button>`];
  }

  async function show() {
    if (!views[state.tab]) state.tab = "dashboard";
    const tab = state.tab;
    try {
      const [body, tools] = await views[tab]();
      if (tab === state.tab) shell(body, tools);
    } catch (err) { toast(err.message, true); }
  }

  // ---------- dialogs ----------
  function modal(title, inner, form, id = "") {
    const d = $("dialog");
    d.innerHTML = `<div class="head"><h2>${title}</h2><button class="btn" data-act="close">✕</button></div><p class="note"></p>${form ? `<form data-form="${form}" data-id="${esc(id)}">${inner}<br><button class="btn primary">Save</button></form>` : inner}`;
    d.showModal();
  }
  // A video is either an uploaded file or a YouTube player address.
  const player = (url) => url.startsWith("https://www.youtube")
    ? `<iframe src="${esc(url)}" title="Video" allowfullscreen style="width:100%;aspect-ratio:16/9;border:0"></iframe>`
    : `<video src="${esc(url)}" controls preload="metadata" style="width:100%"></video>`;
  const videoInputs = `<label class="full">Video file (MP4 or WebM, a short clip under 20 MB)<input type="file" name="video" accept="video/mp4,video/webm"></label>
      <label class="full">Or paste a YouTube link (best for long videos)<input type="url" name="link" placeholder="https://youtu.be/..."></label>`;
  const thumbs = () => $("#thumbs").innerHTML = state.images.map((u, i) => `<figure><img src="${esc(u)}" alt=""><button type="button" data-act="remove-image" data-id="${i}" aria-label="Remove image">×</button></figure>`).join("");

  function editProduct(id) {
    const p = state.data.products.find((x) => x.id === id) || { images: [], specs: {}, stock: 1 };
    state.images = [...p.images];
    const options = (list, current) => list.map((x) => `<option ${x.name.toLowerCase() === String(current || "").toLowerCase() ? "selected" : ""}>${esc(x.name)}</option>`).join("");
    const brands = [...state.data.brands];
    if (p.brand && !brands.some((b) => b.name.toLowerCase() === p.brand.toLowerCase())) brands.push({ name: p.brand });
    modal(id ? "Edit product" : "Add product", `<div class="form">
      <label class="full">Name<input name="name" value="${esc(p.name)}" required maxlength="120"></label>
      <label>Brand<select name="brand">${options(brands, p.brand)}</select></label>
      <label>Category<select name="category">${options(state.data.categories, p.category)}</select></label>
      <label>Price (KES)<input type="number" name="price" min="0" value="${p.price ?? ""}" required></label>
      <label>Stock<input type="number" name="stock" min="0" step="1" value="${p.stock}" required></label>
      <label>Was price (optional, shows as an offer)<input type="number" name="oldPrice" min="0" value="${p.oldPrice || ""}"></label>
      <label>Badge<select name="badge">${["", "New", "Hot"].map((b) => `<option value="${b}" ${b === (p.badge || "") ? "selected" : ""}>${b || "None"}</option>`).join("")}</select></label>
      <label>Condition<select name="condition">${["", "New", "Ex-UK", "Refurbished", "Used"].map((c) => `<option value="${c}" ${c === (p.condition || "") ? "selected" : ""}>${c || "Not shown"}</option>`).join("")}</select></label>
      <label>Warranty<input name="warranty" value="${esc(p.warranty)}" maxlength="80" placeholder="e.g. 6 months shop warranty"></label>
      <label class="full">Condition notes (optional)<input name="conditionNote" value="${esc(p.conditionNote)}" maxlength="300" placeholder="e.g. Light scratches on the lid, battery health 85%"></label>
      <label class="full">Description<textarea name="description" required maxlength="1200">${esc(p.description)}</textarea></label>
      <label class="full">Specifications, one per line, as “Name: value”<textarea name="specs" placeholder="Processor: Intel Core i5&#10;Memory: 16 GB">${esc(Object.entries(p.specs).map(([k, v]) => `${k}: ${v}`).join("\n"))}</textarea></label>
      <div class="full"><label>Photos (up to 12; the first is the cover)<input type="file" accept="image/jpeg,image/png,image/webp" multiple data-upload="product"></label><div class="thumbs" id="thumbs"></div></div>
      <div class="full"><b>Video of this laptop (optional)</b>${(state.data.productVideos || []).filter((v) => id && v.productId === id).length ? `<p class="muted">This laptop already has a video. Remove or hide it under Videos.</p>` : ""}</div>
      ${videoInputs}
      <label class="full"><input type="checkbox" name="featured" ${p.featured ? "checked" : ""}> Feature this product</label></div>`, "product", id || "");
    thumbs();
  }

  function editTerm(kind, id) {
    const item = state.data[kind].find((x) => String(x.id) === id) || { name: "", sortOrder: 0, active: true };
    modal(id ? "Edit" : "Add new", `<div class="form"><label class="full">Name<input name="name" value="${esc(item.name)}" required></label>
      <label>Display order<input type="number" name="sortOrder" value="${item.sortOrder}"></label><label><br><input type="checkbox" name="active" ${item.active ? "checked" : ""}> Show on the store</label></div>`, `term:${kind}`, id || "");
  }

  function editGuide(id) {
    const g = state.data.guides.find((x) => String(x.id) === id) || {};
    modal(id ? "Edit guide" : "Write a guide", `<div class="form"><label class="full">Title<input name="title" value="${esc(g.title)}" required maxlength="120"></label>
      <label class="full">Short summary (shown on Google)<input name="summary" value="${esc(g.summary)}" maxlength="200"></label>
      <label class="full">Text. Use “## ” for headings and “- ” for bullets<textarea name="body" required style="min-height:260px">${esc(g.body)}</textarea></label>
      <label class="full"><input type="checkbox" name="published" ${g.published ? "checked" : ""}> Publish</label></div>`, "guide", id || "");
  }

  function viewOrder(reference) {
    const o = state.data.orders.find((x) => x.reference === reference);
    modal(`Order ${esc(o.reference)}`, `<p><b>${esc(o.name)}</b><br>${esc(o.phone)} · ${esc(o.email)}${o.trackingPhone ? `<br>Tracking number: ${esc(o.trackingPhone)}` : ""}<br>${esc(o.deliveryAddress)}${o.county ? `<br>${esc(o.county)} · delivery ${o.deliveryFee ? money(o.deliveryFee) : "free"}` : ""}</p><br>
      <table>${o.items.map((i) => `<tr><td>${esc(i.name || i.productId)}</td><td>× ${i.quantity}</td><td>${i.unitPrice !== undefined ? money(i.unitPrice * i.quantity) : ""}</td></tr>`).join("")}</table>
      <p><br><b>Total ${money(o.total)}</b> · M-Pesa receipt: ${esc(o.mpesaReceipt || "—")}</p><br><a class="btn" href="/api/orders/${encodeURIComponent(o.reference)}/receipt">⬇ Receipt PDF</a>`);
  }

  function exportCsv() {
    // A leading apostrophe stops spreadsheet programs running customer text as a formula.
    const cell = (v) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [["Reference", "Date", "Customer", "Email", "Phone", "Address", "Total", "Method", "Payment", "Status"],
      ...state.data.orders.map((o) => [o.reference, o.createdAt, o.name, o.email, o.phone, o.deliveryAddress, o.total, o.paymentMethod, o.paymentStatus, o.status])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
    a.download = "orders.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------- events ----------
  const actions = {
    logout: async () => { await api("/api/admin/logout", "POST", {}); showLogin(); },
    menu: () => $(".side").classList.toggle("open"),
    close: () => $("dialog").close(),
    csv: exportCsv,
    counties: () => {
      const box = $("[name=deliveryRates]");
      if (box.value.trim()) return toast("Empty the box first, so nothing you typed is lost.", true);
      box.value = "Mombasa,Kwale,Kilifi,Tana River,Lamu,Taita-Taveta,Garissa,Wajir,Mandera,Marsabit,Isiolo,Meru,Tharaka-Nithi,Embu,Kitui,Machakos,Makueni,Nyandarua,Nyeri,Kirinyaga,Murang'a,Kiambu,Turkana,West Pokot,Samburu,Trans Nzoia,Uasin Gishu,Elgeyo-Marakwet,Nandi,Baringo,Laikipia,Nakuru,Narok,Kajiado,Kericho,Bomet,Kakamega,Vihiga,Bungoma,Busia,Siaya,Kisumu,Homa Bay,Migori,Kisii,Nyamira,Nairobi".split(",").map((c) => `${c} | 0 | `).join("\n");
    },
    journey: (el) => journey(el.dataset.id),
    "delete-order": (el) => deleteOrder(el.dataset.id),
    "confirm-delete-order": async (el) => {
      await api(`/api/admin/orders/${el.dataset.id}?restock=${$("#restock")?.checked ? 1 : 0}`, "DELETE");
      $("dialog").close(); toast("Order deleted."); await show();
    },
    forget: async (el) => { if (!confirm("Delete everything recorded about this visitor?")) return; await api(`/api/admin/visitors/${el.dataset.id}`, "DELETE"); $("dialog").close(); toast("Deleted."); await show(); },
    "edit-product": (el) => editProduct(el.dataset.id),
    "edit-term": (el) => editTerm(el.dataset.kind, el.dataset.id),
    "view-order": (el) => viewOrder(el.dataset.id),
    "edit-guide": (el) => editGuide(el.dataset.id),
    forgot: () => showForgot(),
    "remove-image": (el) => { state.images.splice(Number(el.dataset.id), 1); thumbs(); },
    "new-video": () => modal("Add video", `<div class="form"><label class="full">Title<input name="title" required></label><label class="full">Description<textarea name="description"></textarea></label>
      <label class="full">Also show on this product's page<select name="productId"><option value="">None</option>${state.data.products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></label>
      ${videoInputs}</div>`, "video"),
    "toggle-video": async (el) => { const v = state.data.videos.find((x) => String(x.id) === el.dataset.id); await api(`/api/admin/videos/${v.id}`, "PATCH", { published: !v.published }); await show(); },
    delete: async (el) => { if (!confirm(`Delete “${el.dataset.name}”? This cannot be undone.`)) return; await api(el.dataset.url, "DELETE"); toast("Deleted."); await show(); },
    pay: async (el) => { if (!confirm(`Mark order ${el.dataset.id} as ${el.dataset.next}?`)) return; await api(`/api/admin/orders/${el.dataset.id}/payment`, "PUT", { paymentStatus: el.dataset.next }); await show(); },
    review: async (el) => { await api(`/api/admin/reviews/${el.dataset.id}`, "PATCH", { approved: Boolean(el.dataset.next) }); await show(); },
    resolve: async (el) => { await api(`/api/admin/problems/${el.dataset.id}`, "PATCH", { resolved: Boolean(el.dataset.next) }); await show(); },
    "clear-resolved": async () => { await api("/api/admin/problems", "DELETE"); await show(); },
  };

  document.addEventListener("click", async (e) => {
    const tab = e.target.closest("[data-tab]");
    if (tab) { state.tab = tab.dataset.tab; state.q = ""; location.hash = state.tab; return show(); }
    const el = e.target.closest("[data-act]");
    if (el) { try { await actions[el.dataset.act](el); } catch (err) { toast(err.message, true); } }
  });

  document.addEventListener("change", async (e) => {
    const el = e.target;
    try {
      if (el.dataset.change === "days") { state.days = Number(el.value); await show(); }
      if (el.dataset.change === "status") {
        if (el.value === "cancelled" && !confirm("Cancel this order and return the items to stock?")) return show();
        await api(`/api/admin/orders/${el.dataset.id}/status`, "PUT", { status: el.value });
        toast("Order updated.");
        await show();
      }
      if (el.dataset.upload) {
        const button = el.closest("form").querySelector("button.primary");
        button.disabled = true;
        try {
          for (const file of el.files) {
            const url = await upload(file);
            if (el.dataset.upload === "product") { state.images.push(url); thumbs(); }
            else el.closest("form").elements[el.dataset.upload].value = url;
          }
          toast("Uploaded. Remember to save.");
        } finally { button.disabled = false; el.value = ""; }
      }
    } catch (err) { toast(err.message, true); }
  });

  document.addEventListener("input", (e) => {
    if (e.target.dataset.input !== "search") return;
    state.q = e.target.value;
    const rows = document.querySelectorAll("main tbody tr");
    rows.forEach((r) => (r.hidden = !r.textContent.toLowerCase().includes(state.q.toLowerCase())));
  });

  document.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const kind = form.dataset.form;
    const data = Object.fromEntries(new FormData(form));
    const button = form.querySelector("button.primary");
    button.disabled = true;
    try {
      if (kind === "login") { await api("/api/admin/login", "POST", data); await start(); return; }
      if (kind === "forgot") { const r = await api("/api/admin/forgot", "POST", data); showForgot(r.message); return; }
      if (kind === "reset") { await api("/api/admin/reset", "POST", { ...data, token: resetToken }); history.replaceState({}, "", "/admin"); showLogin("Password saved. Sign in with it now."); return; }
      if (kind === "recovery") { await api("/api/admin/recovery", "PUT", data); form.elements.current.value = ""; toast("Recovery email saved."); }
      if (kind === "guide") {
        const id = form.dataset.id;
        await api(`/api/admin/guides${id ? "/" + id : ""}`, id ? "PATCH" : "POST", { ...data, published: Boolean(data.published) });
        toast("Guide saved."); await show();
      }
      if (kind === "password") { await api("/api/admin/password", "POST", data); form.reset(); toast("Password changed."); }
      if (kind === "site") {
        for (const list of ["heroSlides", "features"]) {
          data[list] = [...form.querySelectorAll(`[data-row="${list}"]`)]
            .map((row) => Object.fromEntries([...row.querySelectorAll("[data-field]")].map((i) => [i.dataset.field, i.value.trim()])))
            .filter((item) => item.title || item.image);
        }
        await api("/api/admin/site", "PUT", data);
        toast("Website updated.");
      }
      if (kind === "product") {
        const specs = {};
        data.specs.split("\n").forEach((line) => { const i = line.indexOf(":"); if (i > 0) specs[line.slice(0, i).trim()] = line.slice(i + 1).trim(); });
        const id = form.dataset.id;
        const { video, link, ...fields } = data;
        const saved = await api(`/api/admin/products${id ? "/" + encodeURIComponent(id) : ""}`, id ? "PATCH" : "POST",
          { ...fields, specs, images: state.images, featured: Boolean(data.featured) });
        let videoError = "";
        if (video?.size || link) {
          button.textContent = "Adding video… please wait";
          const body = new FormData();
          body.set("title", data.name.slice(0, 120));
          body.set("productId", saved?.id || id);
          if (video?.size) body.set("video", video); else body.set("link", link);
          try { await api("/api/admin/videos", "POST", body); } catch (err) { videoError = err.message; }
        }
        await show();
        if (videoError) toast(`Product saved, but the video was not added: ${videoError}`, true); else toast("Product saved.");
      }
      if (kind.startsWith("term:")) {
        const id = form.dataset.id;
        await api(`/api/admin/${kind.slice(5)}${id ? "/" + id : ""}`, id ? "PATCH" : "POST", { ...data, active: Boolean(data.active) });
        toast("Saved."); await show();
      }
      if (kind === "video") {
        button.textContent = "Uploading… please wait";
        await api("/api/admin/videos", "POST", new FormData(form));
        toast("Video uploaded."); await show();
      }
    } catch (err) {
      if (kind === "login") showLogin(err.message); else if (kind === "forgot") showForgot(err.message); else if (kind === "reset") showReset(err.message); else toast(err.message, true);
    } finally { button.disabled = false; }
  });

  async function start() {
    const session = await api("/api/admin/session");
    if (!session.authenticated) return showLogin();
    state.temporaryStorage = session.temporaryStorage;
    try {
      const d = await api("/api/admin/overview?days=1");
      state.badges = { orders: d.newOrders, problems: d.openProblems };
    } catch {}
    await show();
  }
  if (resetToken) showReset();
  else start().catch(() => showLogin("Could not reach the server."));
})();
