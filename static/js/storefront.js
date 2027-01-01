/* ============================================================
   LaptopPlace Kenya — COMPLETE storefront SPA
   Features:
   - Logo, hero carousel (flashing laptop images)
   - Brand tabs in header nav (Samsung, HP, Dell, ...)
   - Filter bar (category chips) + search
   - Product grid + cards with compare checkbox
   - Compare tray in header, compare page, AI comparison
   - Cart slide-out drawer
   - "We're Online" chat bubble
   - Collapsible WhatsApp + TikTok FAB
   - Product detail: gallery, thumbs, specs, assistant, similar
   - AI assistant chat on product page
   - Guest checkout, M-Pesa, offline payment, payment polling
   - Admin lives separately: /admin (admin.js)
   - Impersonation: "View as customer" banner + toggle
   - Visit tracking, toast notifications, reduced motion
   ============================================================ */

(() => {
  "use strict";

  const app = document.querySelector("#app");
  const FALLBACK_IMAGE = "/static/images/laptop1.jpg";
  const CART_KEY = "synkline-cart";
  const VISITOR_KEY = "synkline-visitor";
  const LAST_ORDER_KEY = "synkline-last-order-reference";
  const COMPARE_KEY = "synkline-compare";
  const MAX_COMPARE = 4;

  // Website text, contacts and slides are edited in Admin > Website.
  const site = () => state.settings.site || {};
  const slides = () => site().heroSlides || [];
  const waLink = () => `https://wa.me/${encodeURIComponent(site().whatsapp || "")}`;
  const telLink = () => `tel:${String(site().phone || "").replace(/[^+\d]/g, "")}`;

  // ============================================================
  // HELPERS
  // ============================================================
  const escapeHtml = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));

  const money = (v) =>
    new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: "KES",
      maximumFractionDigits: 0,
    }).format(Number(v || 0));

  const safeImage = (v) => {
    const s = String(v || "");
    if (
      s.startsWith("/images/") ||
      s.startsWith("/uploads/") ||
      s.startsWith("/static/") ||
      s.startsWith("https://")
    ) {
      return s;
    }
    return FALLBACK_IMAGE;
  };

  const toast = (msg, kind = "info") => {
    const existing = document.querySelector(".ppk-toast");
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = `ppk-toast ${kind}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  };

  // ============================================================
  // STATE
  // ============================================================
  const state = {
   receiptData: null,
    receiptLoading: false,
    route: location.pathname,
    budget: "",
    sort: "featured",
    brandModal: "",
    categories: [],
    videos: [],
    productId: null,
    products: [],
    filteredProducts: [],
    brands: [],
    search: "",
    category: "",
    activeBrand: "",
    gridTitle: "Laptops for sale",
    cart: loadCart(),
    compare: loadCompare(),
    settings: { accentColor: "#0b7a55", mpesaEnabled: false, offlinePaymentEnabled: true },
    visitorId: getOrCreateVisitorId(),
    selectedProduct: null,
    galleryIndex: 0,
    assistantMessages: [],
    assistantLoading: false,
    checkoutSubmitting: false,
    orderResult: null,
    paymentStatus: null,
    paymentMessage: null,
    impersonating: false,
    impersonationVisitorId: null,
    contactFabOpen: false,
    onlineDismissed: false,
    cartDrawerOpen: false,
    aiCompareLoading: false,
    aiCompareOutput: "",
    aiCompareError: "",
    county: "",
    heroIndex: 0,
    heroTimer: null,
  };

  // ============================================================
  // STORAGE
  // ============================================================
  function loadCart() {
    try {
      const r = localStorage.getItem(CART_KEY);
      const p = r ? JSON.parse(r) : [];
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  }
  function loadCompare() {
    try {
      const r = localStorage.getItem(COMPARE_KEY);
      const p = r ? JSON.parse(r) : [];
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  function saveCompare() {
    localStorage.setItem(COMPARE_KEY, JSON.stringify(state.compare));
  }
  function getOrCreateVisitorId() {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id || id.length < 16) {
      id = (
        crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`
      ).replace(/-/g, "");
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  }

  // ============================================================
  // CART
  // ============================================================
  const cartCount = () =>
    state.cart.reduce((s, i) => s + Number(i.quantity || 0), 0);
  const cartTotal = () =>
    state.cart.reduce((sum, i) => sum + (state.products.find((p) => p.id === i.productId)?.price || 0) * Number(i.quantity || 0), 0);

  function addToCart(pid, qty = 1) {
    const p = state.products.find((x) => x.id === pid);
    if (!p) return;
    const e = state.cart.find((i) => i.productId === pid);
    if ((e?.quantity || 0) + qty > p.stock) {
      toast(`Only ${p.stock} available.`, "error");
      return;
    }
    if (e) e.quantity += qty;
    else state.cart.push({ productId: pid, quantity: qty });
    saveCart();
    render();
    toast("Added to cart", "success");
    trackVisit(location.pathname, "cart", p.name);
  }
  function updateCartQty(pid, q) {
    q = Math.max(0, Number(q) || 0);
    const i = state.cart.find((x) => x.productId === pid);
    if (!i) return;
    if (q === 0) state.cart = state.cart.filter((x) => x.productId !== pid);
    else i.quantity = q;
    saveCart();
    render();
  }
  function removeFromCart(pid) {
    state.cart = state.cart.filter((i) => i.productId !== pid);
    saveCart();
    render();
  }
  function clearCart() {
    state.cart = [];
    saveCart();
  }

  // ============================================================
  // COMPARE
  // ============================================================
  const compareCount = () => state.compare.length;
  const isComparing = (pid) => state.compare.includes(pid);

  function toggleCompare(pid) {
    if (isComparing(pid)) {
      state.compare = state.compare.filter((id) => id !== pid);
    } else {
      if (state.compare.length >= MAX_COMPARE) {
        toast(`Compare up to ${MAX_COMPARE} laptops.`, "error");
        return;
      }
      state.compare.push(pid);
    }
    saveCompare();
    render();
  }
  function clearCompare() {
    state.compare = [];
    saveCompare();
    render();
  }

  // ============================================================
  // API
  // ============================================================
  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
        ...(options.headers || {}),
      },
      ...options,
    });
    let body = null;
    try {
      body = await res.json();
    } catch {}
    if (!res.ok) {
      const msg =
        (body && (body.error || body.message)) ||
        `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return body;
  }

  // ============================================================
  // NAVIGATION
  // ============================================================
  function navigate(path) {
    history.pushState({}, "", path);
    state.route = path;
    trackVisit(path);
    window.scrollTo(0, 0);
    handleRoute();
  }
  window.addEventListener("popstate", () => {
    state.brandModal = history.state?.brand || "";
    renderModal();
    if (state.route === location.pathname) return;
    state.route = location.pathname;
    handleRoute();
  });
  const ICONS = {
    book: "M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h14", chat: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z",
    heart: "M12 20s-8-4.6-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.400 12 20 12 20z", cart: "M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01",
    home: "M4 11 12 4l8 7v9H4z", filter: "M4 6h16M7 12h10M10 18h4", menu: "M4 7h16M4 12h16M4 17h16",
    truck: "M3 6h11v10H3zM14 9h4l3 4v3h-7M7 19h.01M17 19h.01", shield: "M12 3 4 6v6c0 5 3.400 7.800 8 9 4.600-1.200 8-4 8-9V6z", card: "M3 6h18v12H3zM3 10h18",
  };
  const icon = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
  const EMOJI = { "🚚": "truck", "🛡️": "shield", "💬": "chat", "💳": "card" };
  const slugify = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // /brand/hp and /category/creator show the store already filtered.
  function applyRouteFilters() {
    const [, kind, slug] = state.route.split("/");
    state.activeBrand = kind === "brand" ? state.brands.find((b) => b.slug === slug)?.name || "" : "";
    state.category = kind === "category" ? state.categories.find((c) => slugify(c) === slug) || "" : "";
    // /laptops-under-30000 and friends
    state.maxPrice = Number(state.route.match(/^\/laptops-under-(\d+)$/)?.[1] || 0);
    applyFilters();
  }

  function handleRoute() {
    const path = state.route;
    if (path.startsWith("/product/")) {
      state.productId = decodeURIComponent(path.slice("/product/".length));
      loadProductDetail();
    } else if (path === "/checkout") {
      render();
    } else if (path === "/compare") {
      render();
    } else {
      state.productId = null;
      applyRouteFilters();
      render();
    }
  }

  // ============================================================
  // IMPERSONATION BANNER
  // ============================================================
  function renderImpersonationBanner() {
    if (!state.impersonating) return "";
    return `<div class="ppk-impersonation-banner">
      <div class="container">
        <span>👁️ Viewing as customer (admin preview)</span>
        <button class="ppk-btn ppk-btn-sm" id="stop-impersonation-btn">Exit preview</button>
      </div>
    </div>`;
  }

  // ============================================================
  // HEADER
  // ============================================================
  function renderTopbar() {
    return `<div class="ppk-topbar"><div class="container"><span>${escapeHtml(site().topbarText)}</span><div class="ppk-contact"><a href="${escapeHtml(telLink())}">📞 ${escapeHtml(site().phone)}</a><a href="mailto:${escapeHtml(site().email)}">✉️ ${escapeHtml(site().email)}</a></div></div></div>${site().announcement ? `<div class="ppk-announcement">${escapeHtml(site().announcement)}</div>` : ""}`;
  }

  function renderHeader() {
    const count = cartCount();
    return `${renderImpersonationBanner()}<header class="ppk-header"><div class="container"><div class="ppk-header-row">
      <a class="ppk-logo" href="/" data-nav="/">${site().logoUrl ? `<img src="${escapeHtml(safeImage(site().logoUrl))}" alt="${escapeHtml(site().storeName)}" />` : `<img src="/static/images/laptop1.jpg" alt="${escapeHtml(site().storeName)}" onerror="this.style.display='none';this.nextElementSibling.style.display='contents'" /><span style="display:none"><i class="ppk-logo-mark">💻</i>${escapeHtml(site().storeName)}</span>`}</a>
      <form class="ppk-search" id="search-form" role="search"><input type="search" id="search-input" aria-label="Search laptops" placeholder="Search e.g. HP i5 16GB" value="${escapeHtml(state.search)}" /><button type="submit"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg><span>Search</span></button></form>
      <div class="ppk-actions">
        <a class="ppk-action ppk-hide-sm" href="/guides">${icon("book")}<span>Guides</span></a>
        <a class="ppk-action ppk-hide-sm" href="${escapeHtml(waLink())}" target="_blank" rel="noopener">${icon("chat")}<span>Help</span></a>
        <button class="ppk-action ppk-hide-sm" data-track="">${icon("truck")}<span>Track order</span></button>
        <button class="ppk-action" data-saved aria-label="Saved laptops">${icon("heart")}<span>Saved</span>${savedIds().length ? `<b class="ppk-badge">${savedIds().length}</b>` : ""}</button>
        <button class="ppk-action" id="open-cart-btn" aria-label="Open cart">${icon("cart")}<span>${count ? money(cartTotal()) : "Cart"}</span>${count > 0 ? `<b class="ppk-badge">${count}</b>` : ""}</button>
      </div>
    </div></div></header>${renderCompareTray()}`;
  }

  function renderCompareTray() {
    const c = compareCount();
    if (c === 0) {
      return "";
    }
    const items = state.compare
      .map((id) => state.products.find((p) => p.id === id))
      .filter(Boolean);
    return `<div class="ppk-compare-tray"><div class="container"><span>Compare (<strong>${c}</strong>)</span><div class="ppk-compare-items">${items
      .map(
        (p) =>
          `<span class="ppk-compare-chip">${escapeHtml(
            p.name
          )}<button data-compare-remove="${escapeHtml(
            p.id
          )}" aria-label="Remove">×</button></span>`
      )
      .join("")}</div><div class="ppk-compare-actions"><button class="ppk-btn ppk-btn-sm" data-compare-clear>Clear</button><button class="ppk-btn ppk-btn-sm ppk-btn-primary" data-nav="/compare">Compare now</button></div></div></div>`;
  }

  // ============================================================
  // BRAND TABS (replaces category nav)
  // ============================================================
  const slug = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const ofBrand = (name) => state.products.filter((p) => p.brand.toLowerCase() === name.toLowerCase());

  function renderNav() {
    const active = state.activeBrand.toLowerCase();
    return `<nav class="ppk-nav ppk-mainnav" aria-label="Brands and categories"><div class="container">
      <details class="ppk-allcats"><summary>${icon("menu")} All categories</summary><div class="ppk-allcats-panel">
        <b>Laptop types</b>${state.categories.map((c) => `<a href="/category/${slug(c)}">${escapeHtml(c)} laptops</a>`).join("")}
        <b>Brands</b>${state.brands.map((b) => `<a href="/brand/${escapeHtml(b.slug)}">${escapeHtml(b.name)}</a>`).join("")}
        <b>Help</b><a href="/guides">Buying guides</a><a href="/contact">Contact us</a></div></details>
      <a href="#help-me-choose" data-finder>Help me choose</a><a href="#track-order" data-track="">Track order</a><a href="/" data-nav="/" class="${!active ? "active" : ""}">All laptops</a>
      ${state.brands
        .map((b) => {
          const items = ofBrand(b.name).slice(0, 5);
          return `<span class="ppk-navitem"><a href="/brand/${escapeHtml(b.slug)}" data-brand="${escapeHtml(b.slug)}" class="${b.name.toLowerCase() === active ? "active" : ""}">${escapeHtml(b.name)}</a>${
            items.length ? `<span class="ppk-sub">${items.map((p) => `<a href="/product/${escapeHtml(p.id)}" data-nav="/product/${escapeHtml(p.id)}">${escapeHtml(p.name)}</a>`).join("")}<a href="/brand/${escapeHtml(b.slug)}"><b>All ${escapeHtml(b.name)} laptops →</b></a></span>` : ""}</span>`;
        })
        .join("")}
    </div></nav>`;
  }

  // ============================================================
  // HOME PAGE BLOCKS: category tiles, themed rows, promo tiles
  // ============================================================
  const isFiltering = () => Boolean(state.search || state.category || state.budget || state.sort !== "featured");

  function renderCategoryTiles() {
    const tiles = state.categories.map((c) => {
      const items = state.products.filter((p) => p.category.toLowerCase() === c.toLowerCase());
      if (!items.length) return "";
      return `<a class="ppk-tile" href="/category/${slug(c)}"><img src="${escapeHtml(safeImage(items[0].images?.[0]))}" alt="" loading="lazy" /><div><h3>${escapeHtml(c)} laptops</h3><span>${items.length} to choose from</span></div></a>`;
    }).join("");
    return tiles ? `<section class="ppk-section"><div class="ppk-section-head"><h2>${escapeHtml(site().categoryTitle || "")}</h2></div><div class="ppk-tiles">${tiles}</div></section>` : "";
  }

  // A highlight row only appears when it has enough laptops to look right.
  function renderRow(title, items) {
    if (items.length < 4) return "";
    return `<section class="ppk-section ppk-row"><div class="ppk-section-head"><h2>${escapeHtml(title)}</h2></div><div class="ppk-grid ppk-scroller">${items.slice(0, 8).map(renderProductCard).join("")}</div></section>`;
  }

  function renderPromos() {
    const { promoTitle = "", promoText = "", promoButton = "" } = site();
    if (!promoTitle && !promoText) return "";
    const finder = `<button type="button" class="ppk-btn ppk-btn-primary" data-finder>Help me choose</button>`;
    const button = promoButton ? `<a class="ppk-btn ppk-btn-primary" href="${escapeHtml(askLink("Hi, please help me choose a laptop."))}" target="_blank" rel="noopener">${icon("chat")} ${escapeHtml(promoButton)}</a>` : "";
    return `<div class="ppk-promos"><div class="ppk-promo"><div><strong>${escapeHtml(promoTitle)}</strong><small>${escapeHtml(promoText)}</small></div><div class="ppk-empty-actions">${finder}${button}</div></div></div>`;
  }

  function renderHomeRows() {
    const stocked = state.products.filter((p) => p.stock > 0);
    return `${renderCategoryTiles()}${renderRow("Offers", stocked.filter((p) => p.oldPrice > p.price))}${renderRow("Just arrived", stocked.filter((p) => p.badge === "New"))}`;
  }

  // ============================================================
  // SAVED LAPTOPS (kept in the visitor's own browser)
  // ============================================================
  function savedIds() {
    try {
      const ids = JSON.parse(localStorage.getItem("synkline-saved") || "[]");
      return Array.isArray(ids) ? ids.filter((id) => !state.products.length || state.products.some((p) => p.id === id)) : [];
    } catch { return []; }
  }
  function toggleSaved(id) {
    const ids = savedIds();
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    try { localStorage.setItem("synkline-saved", JSON.stringify(next)); } catch {}
    render();
  }

  // ============================================================
  // HERO CAROUSEL
  // ============================================================
  function renderHeroCarousel() {
    if (!slides().length) return "";
    state.heroIndex %= slides().length;
    return `<section class="ppk-hero-carousel" id="hero-carousel">
      <div class="ppk-hero-slides" id="hero-slides" style="transform:translateX(-${state.heroIndex * 100}%)">${slides().map(
        (s, i) =>
          `<div class="ppk-hero-slide"><img src="${escapeHtml(
            s.image
          )}" alt="${escapeHtml(
            s.title
          )}" /><div class="ppk-hero-overlay"><div class="ppk-hero-copy"><span class="ppk-hero-eyebrow">${escapeHtml(
            s.eyebrow
          )}</span><${i ? "h2" : "h1"}>${escapeHtml(
            s.title
          )}</${i ? "h2" : "h1"}><p>${escapeHtml(
            s.text
          )}</p><button class="ppk-hero-cta" data-scroll="products">${escapeHtml(
            s.cta
          )} →</button></div></div></div>`
      ).join("")}</div>
      <button class="ppk-hero-arrow ppk-hero-prev" id="hero-prev" aria-label="Previous slide">‹</button>
      <button class="ppk-hero-arrow ppk-hero-next" id="hero-next" aria-label="Next slide">›</button>
      <div class="ppk-hero-dots" id="hero-dots">${slides().map(
        (_, i) =>
          `<button class="ppk-hero-dot ${
            i === state.heroIndex ? "active" : ""
          }" data-hero-dot="${i}" aria-label="Go to slide ${
            i + 1
          }"></button>`
      ).join("")}</div>
    </section>`;
  }

  function startHeroTimer() {
    stopHeroTimer();
    if (slides().length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    state.heroTimer = setInterval(() => {
      state.heroIndex = (state.heroIndex + 1) % slides().length;
      updateHeroCarousel();
    }, 4000);
  }
  function stopHeroTimer() {
    if (state.heroTimer) {
      clearInterval(state.heroTimer);
      state.heroTimer = null;
    }
  }
  function updateHeroCarousel() {
    const slides = document.querySelector("#hero-slides");
    if (slides) slides.style.transform = `translateX(-${state.heroIndex * 100}%)`;
    document
      .querySelectorAll("[data-hero-dot]")
      .forEach((d, i) => d.classList.toggle("active", i === state.heroIndex));
  }

  // ============================================================
  // FEATURE STRIP
  // ============================================================
  function renderFeatures() {
    const items = site().features || [];
    return `<section class="ppk-features">${items
      .map(
        (i) => `<div class="ppk-feature">
          <div class="ppk-feature-icon">${EMOJI[i.icon] ? icon(EMOJI[i.icon]) : escapeHtml(i.icon)}</div>
          <div><h3>${escapeHtml(i.title)}</h3><p>${escapeHtml(i.text)}</p></div>
        </div>`
      )
      .join("")}</section>`;
  }

  // ============================================================
  // FILTER BAR
  // ============================================================
  const BUDGETS = [
    ["", "Any budget", 0, Infinity],
    ["a", "Under 30K", 0, 30000],
    ["b", "30K – 60K", 30000, 60000],
    ["c", "60K – 100K", 60000, 100000],
    ["d", "Over 100K", 100000, Infinity],
  ];

  function renderFilterbar() {
    const chip = (label, attr, value, on) => `<button class="ppk-chip ${on ? "active" : ""}" ${attr}="${escapeHtml(value)}" aria-pressed="${on}">${escapeHtml(label)}</button>`;
    const total = state.filteredProducts.length;
    return `<div class="ppk-filterbar" id="filterbar">
      <div class="ppk-filter-row"><b>Type</b><div class="ppk-chips">${["", ...state.categories].map((c) => chip(c || "All", "data-category", c, c.toLowerCase() === state.category.toLowerCase())).join("")}</div></div>
      <div class="ppk-filter-row"><b>Budget (KES)</b><div class="ppk-chips">${BUDGETS.map(([id, label]) => chip(label, "data-budget", id, id === state.budget)).join("")}</div></div>
      <div class="ppk-filter-meta"><span><strong>${total}</strong> laptop${total === 1 ? "" : "s"} found${state.search ? ` for “${escapeHtml(state.search)}”` : ""}</span>
        <label>Sort <select id="sort-select">${[["featured", "Recommended"], ["low", "Price: low to high"], ["high", "Price: high to low"]].map(([v, l]) => `<option value="${v}" ${v === state.sort ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
    </div>`;
  }

  // ============================================================
  // PRODUCT GRID
  // ============================================================
  const askLink = (text) => `${waLink()}?text=${encodeURIComponent(text)}`;

  function renderProductCard(p) {
    const sc = p.stock <= 0 ? "out" : p.stock <= 3 ? "low" : "in";
    const st = p.stock <= 0 ? "Out of stock" : p.stock <= 3 ? `Only ${p.stock} left` : "In stock";
    const url = `/product/${escapeHtml(p.id)}`;
    const specs = ["Processor", "Memory", "Storage", "Screen"].map((k) => p.specs?.[k]).filter(Boolean);
    const offer = p.oldPrice > p.price;
    const tag = p.stock <= 0 ? "Sold out" : offer ? `-${Math.max(1, Math.round((1 - p.price / p.oldPrice) * 100))}%` : p.badge || (p.featured ? "★ Top pick" : "");
    const saved = savedIds().includes(p.id);
    return `<article class="ppk-card">
      <div class="ppk-card-media">
        <a href="${url}" data-nav="${url}"><img src="${escapeHtml(safeImage(p.images?.[0]))}" alt="${escapeHtml(p.name)}" loading="lazy" />${p.images?.[1] ? `<img class="ppk-card-alt" src="${escapeHtml(safeImage(p.images[1]))}" alt="" loading="lazy" />` : ""}</a>
        ${tag ? `<span class="ppk-card-tag featured ppk-tag-${p.stock <= 0 ? "out" : offer ? "offer" : "new"}">${escapeHtml(tag)}</span>` : ""}
        <button class="ppk-heart ${saved ? "on" : ""}" data-save="${escapeHtml(p.id)}" aria-pressed="${saved}" aria-label="Save ${escapeHtml(p.name)}">${saved ? "♥" : "♡"}</button>
        <label class="ppk-card-compare"><input type="checkbox" data-compare-toggle="${escapeHtml(p.id)}" ${isComparing(p.id) ? "checked" : ""} />Compare</label>
      </div>
      <div class="ppk-card-body">
        <span class="ppk-card-brand">${escapeHtml(p.brand)}</span>
        <a class="ppk-card-title" href="${url}" data-nav="${url}">${escapeHtml(p.name)}</a>
        <div class="ppk-card-specs">${specs.map((v) => `<span>${escapeHtml(v)}</span>`).join("")}</div>
        <span class="ppk-card-price">${money(p.price)}${offer ? ` <s>${money(p.oldPrice)}</s>` : ""}</span>
        <span class="ppk-card-stock ${sc}">${st}</span>
        ${p.condition || p.warranty ? `<span class="ppk-card-cover">${escapeHtml([p.condition, p.warranty && `Warranty: ${p.warranty}`].filter(Boolean).join(" · "))}</span>` : ""}
        <div class="ppk-card-buttons">
          <button class="ppk-btn ppk-btn-primary" data-buy="${escapeHtml(p.id)}" ${p.stock <= 0 ? "disabled" : ""}>Buy now</button>
          <button class="ppk-btn" data-add="${escapeHtml(p.id)}" aria-label="Add ${escapeHtml(p.name)} to cart" ${p.stock <= 0 ? "disabled" : ""}>${icon("cart")}</button>
          <a class="ppk-btn ppk-btn-wa" href="${escapeHtml(askLink(`Hi, I'm interested in the ${p.name} (${money(p.price)}).`))}" target="_blank" rel="noopener" aria-label="Ask about ${escapeHtml(p.name)} on WhatsApp">${icon("chat")}</a>
        </div>
      </div>
    </article>`;
  }

  function renderProductGrid(products, title) {
    return `<section class="ppk-section" id="products"><div class="ppk-section-head"><h2>${escapeHtml(title)}</h2><button class="ppk-section-link" data-reset>View all →</button></div>${
      products.length
        ? `<div class="ppk-grid">${products.map(renderProductCard).join("")}</div>`
        : `<div class="ppk-empty"><h3>No laptops match yet</h3><p>Change the filters, or tell us what you need and we'll help.</p><p class="ppk-empty-actions"><button class="ppk-btn" data-reset>Clear filters</button> <a class="ppk-btn ppk-btn-wa" href="${escapeHtml(askLink("Hi, I'm looking for a laptop. Can you help?"))}" target="_blank" rel="noopener">💬 Ask on WhatsApp</a></p></div>`
    }</section>`;
  }

  // ============================================================
  // BRAND POP-UP
  // ============================================================
  function renderModal() {
    const root = document.querySelector("#modal-root");
    const savedView = state.brandModal === "__saved";
    const brand = savedView ? { name: "Saved" } : state.brands.find((b) => b.slug === state.brandModal);
    document.body.classList.toggle("ppk-locked", Boolean(brand));
    if (!brand) {
      root.innerHTML = "";
      return;
    }
    const scroll = root.querySelector(".ppk-modal-body")?.scrollTop || 0;
    const items = state.products.filter((p) => (savedView ? savedIds().includes(p.id) : p.brand.toLowerCase() === brand.name.toLowerCase())).sort((a, b) => a.price - b.price);
    const name = escapeHtml(brand.name);
    root.innerHTML = `<div class="ppk-modal-backdrop" data-close-modal></div>
      <div class="ppk-modal" role="dialog" aria-modal="true" aria-labelledby="brand-title">
        <div class="ppk-modal-head"><div><h2 id="brand-title">${name} laptops</h2><p>${items.length ? `${items.length} available, lowest price first` : "None listed right now"}</p></div>
          <div class="ppk-modal-actions">${cartCount() ? `<button class="ppk-btn ppk-btn-sm" data-modal-cart>🛒 Cart (${cartCount()})</button>` : ""}<button class="ppk-modal-close" data-close-modal aria-label="Close">×</button></div></div>
        <div class="ppk-modal-body">${
          items.length
            ? `<div class="ppk-grid">${items.map(renderProductCard).join("")}</div>`
            : savedView ? `<div class="ppk-empty"><h3>Nothing saved yet</h3><p>Tap ♡ on a laptop to keep it here.</p></div>` : `<div class="ppk-empty"><h3>Looking for a ${name}?</h3><p>Tell us your budget and what you'll use it for.</p><p class="ppk-empty-actions"><a class="ppk-btn ppk-btn-wa" href="${escapeHtml(askLink(`Hi, do you have any ${brand.name} laptops?`))}" target="_blank" rel="noopener">💬 Ask about ${name}</a></p></div>`
        }</div>
      </div>`;
    root.querySelector(".ppk-modal-body").scrollTop = scroll;
  }

  function openBrand(slug) {
    state.brandModal = slug;
    history.pushState({ brand: slug }, "");
    renderModal();
    document.querySelector(".ppk-modal-close")?.focus();
    if (slug !== "__saved") trackVisit(`/brand/${slug}`);
  }
  function closeBrand() {
    if (history.state?.brand) history.back(); // the popstate handler closes it
    else {
      state.brandModal = "";
      renderModal();
    }
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.brandModal) closeBrand();
  });

  // ============================================================
  // CONTACT FAB
  // ============================================================
  function renderContactFab() {
    const o = state.contactFabOpen;
    return `<div class="ppk-contact-fab ${
      o ? "open" : ""
    }" id="contact-fab">
      <div class="ppk-contact-fab-menu">
        <a class="ppk-contact-fab-link ppk-wa" href="${escapeHtml(waLink())}" target="_blank" rel="noopener">
          <span class="ppk-fab-icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg></span>Chat on WhatsApp</a>
        ${site().tiktokUrl ? `<a class="ppk-contact-fab-link ppk-tt" href="${escapeHtml(site().tiktokUrl)}" target="_blank" rel="noopener">
          <span class="ppk-fab-icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-5.2 1.74 2.89 2.89 0 012.31-4.64 2.93 2.93 0 01.88.13V9.4a6.84 6.84 0 00-1-.05A6.33 6.33 0 005 20.1a6.34 6.34 0 0010.86-4.43v-7a8.16 8.16 0 004.77 1.52v-3.4a4.85 4.85 0 01-1-.1z"/></svg></span>Follow on TikTok</a>` : ""}
      </div>
      <button class="ppk-contact-fab-toggle" id="contact-fab-toggle" type="button" aria-expanded="${o}" aria-label="${
      o ? "Close contact options" : "Open contact options"
    }">
        <svg class="ppk-icon-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
        <svg class="ppk-icon-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
    </div>`;
  }

  function renderCartDrawer() {
    const o = state.cartDrawerOpen;
    const items = state.cart
      .map((ci) => {
        const p = state.products.find((x) => x.id === ci.productId);
        return p ? { ...ci, product: p } : null;
      })
      .filter(Boolean);
    const total = items.reduce((s, i) => s + i.product.price * i.quantity, 0);
    return `<div class="ppk-drawer-backdrop ${
      o ? "open" : ""
    }" id="cart-backdrop"></div>
      <aside class="ppk-drawer ${
        o ? "open" : ""
      }" id="cart-drawer" aria-hidden="${!o}">
        <div class="ppk-drawer-head"><h2>Your cart (${cartCount()})</h2><button class="ppk-drawer-close" id="close-cart-btn" aria-label="Close cart">×</button></div>
        <div class="ppk-drawer-body">${
          items.length
            ? items
                .map(
                  (i) => `<div class="ppk-order-line">
                    <img src="${escapeHtml(
                      safeImage(i.product.images?.[0])
                    )}" alt="" />
                    <div>
                      <h3>${escapeHtml(i.product.name)}</h3>
                      <div class="ppk-order-meta">Qty ${i.quantity}</div>
                      <div class="ppk-order-meta">
                        <button class="ppk-btn ppk-btn-sm" data-cart-dec="${escapeHtml(
                          i.productId
                        )}">−</button>
                        <button class="ppk-btn ppk-btn-sm" data-cart-inc="${escapeHtml(
                          i.productId
                        )}">+</button>
                        <button class="ppk-btn ppk-btn-sm ppk-btn-danger" data-cart-remove="${escapeHtml(
                          i.productId
                        )}">Remove</button>
                      </div>
                    </div>
                    <div class="ppk-order-price">${money(
                      i.product.price * i.quantity
                    )}</div>
                  </div>`
                )
                .join("")
            : `<div class="ppk-drawer-empty">Your cart is empty.</div>`
        }</div>
        <div class="ppk-drawer-foot">
          <div class="ppk-order-total"><span>Total</span><span>${money(total)}</span></div>
          <button class="ppk-btn ppk-btn-primary ppk-btn-block" id="drawer-checkout-btn" ${
            items.length ? "" : "disabled"
          }>Checkout</button>
        </div>
      </aside>`;
  }

  function renderFooter() {
    const social = [["TikTok", site().tiktokUrl], ["Facebook", site().facebookUrl], ["Instagram", site().instagramUrl], ["YouTube", site().youtubeUrl]]
      .filter(([, url]) => url)
      .map(([name, url]) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${name}</a>`)
      .join("");
    return `<footer class="ppk-footer"><div class="container"><div class="ppk-footer-grid">
      <div><h4>${escapeHtml(site().storeName)}</h4><p>${escapeHtml(site().footerText)}</p>${social}</div>
      <div><h4>Shop by brand</h4>${state.brands.slice(0, 6).map((b) => `<a href="/brand/${escapeHtml(b.slug)}" data-brand="${escapeHtml(b.slug)}">${escapeHtml(b.name)} laptops</a>`).join("")}</div>
      <div><h4>Help</h4><a href="/guides">Buying guides</a><a href="/about">About us</a><a href="/contact">Contact</a><a href="/track">Track your order</a><a href="/privacy">Privacy policy</a>${site().termsText ? `<a href="/terms">Delivery, warranty &amp; returns</a>` : ""}<a href="#" data-report>Report a problem</a></div>
      <div><h4>Talk to us</h4><a href="${escapeHtml(telLink())}">📞 ${escapeHtml(site().phone)}</a><a href="mailto:${escapeHtml(site().email)}">✉️ ${escapeHtml(site().email)}</a><p style="margin-top:6px">${escapeHtml(site().location)}</p></div>
    </div><div class="ppk-footer-bottom">© ${new Date().getFullYear()} ${escapeHtml(site().storeName)}. All rights reserved. · <a href="/admin">Admin</a></div></div></footer>`;
  }

  // Things that float above the page.
  function renderWeonline() {
    if (state.onlineDismissed || (!site().helpTitle && !site().helpText)) return "";
    return `<div class="ppk-weonline"><div class="ppk-weonline-bubble"><button class="ppk-weonline-close" data-close-online aria-label="Close">×</button><strong>${escapeHtml(site().helpTitle || "")}</strong>${escapeHtml(site().helpText || "")}<a href="${escapeHtml(waLink())}" target="_blank" rel="noopener">Chat with us →</a></div></div>`;
  }

  function renderOverlays() {
    return `<nav class="ppk-bottombar" aria-label="Quick actions"><a href="/" data-nav="/">${icon("home")}<span>Home</span></a><button data-scroll="filterbar">${icon("filter")}<span>Filter</span></button><a href="${escapeHtml(waLink())}" target="_blank" rel="noopener">${icon("chat")}<span>WhatsApp</span></a><button data-track="">${icon("truck")}<span>Track</span></button><button id="open-cart-btn">${icon("cart")}<span>Cart${cartCount() ? ` (${cartCount()})` : ""}</span></button></nav>${renderContactFab()}${renderWeonline()}${renderCartDrawer()}<button class="ppk-top" data-top aria-label="Back to top">↑</button>`;
  }

  // Videos uploaded in the admin. With a product id, only that product's videos.
  function renderVideos(productId) {
    const list = state.videos.filter((v) => !productId || v.productId === productId);
    if (!list.length) return "";
    return `<section class="ppk-section"><div class="ppk-section-head"><h2>Videos</h2></div><div class="ppk-videos">${list
      .map((v) => `<figure>${v.url.startsWith("https://www.youtube")
        ? `<iframe src="${escapeHtml(v.url)}" title="${escapeHtml(v.title)}" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe>`
        : `<video src="${escapeHtml(v.url)}" controls preload="metadata" playsinline></video>`}<figcaption><strong>${escapeHtml(v.title)}</strong><p>${escapeHtml(v.description)}</p></figcaption></figure>`)
      .join("")}</div></section>`;
  }

  function renderAbout() {
    if (!site().aboutText) return "";
    return `<section class="ppk-section ppk-panel"><h2>${escapeHtml(site().aboutTitle || "About us")}</h2><p class="ppk-about">${escapeHtml(site().aboutText)}</p></section>`;
  }

  function renderHome() {
    const [, kind] = state.route.split("/");
    const name = state.activeBrand || state.category;
    const filtered = kind === "brand" || kind === "category" || Boolean(state.maxPrice);
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">${
      filtered
        ? `<div class="ppk-listing-head"><p class="ppk-crumbs"><a href="/" data-nav="/">Home</a> / ${escapeHtml(name || "Budget")}</p><h1>${state.maxPrice ? `Laptops under ${money(state.maxPrice)} in Kenya` : `${escapeHtml(name)} laptops in Kenya`}</h1></div>`
        : `${renderHeroCarousel()}${renderFeatures()}<div class="ppk-trackstrip"><span><b>Already ordered?</b> Check where your laptop is with your order reference or phone number.</span><button type="button" class="ppk-btn ppk-btn-primary" data-track="">${icon("truck")} Track order</button></div><div id="home-extras" ${isFiltering() ? "hidden" : ""}>${renderHomeRows()}</div>`
    }${renderFilterbar()}${renderProductGrid(state.filteredProducts, state.gridTitle)}${filtered ? "" : `${renderPromos()}${renderVideos()}${renderAbout()}`}</main>`;
  }

  // ============================================================
  // DETAIL PAGE
  // ============================================================
  function renderDetail() {
    const p = state.selectedProduct;
    if (!p) {
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container"><div class="ppk-empty"><h3>Laptop not found</h3><p>It may have been removed.</p></div></main>`;
    }
    const imgs = (p.images?.length ? p.images : [FALLBACK_IMAGE]).map(safeImage);
    const active = imgs[state.galleryIndex] || imgs[0];
    const sc = p.stock <= 0 ? "sold" : p.stock <= 3 ? "low" : "";
    const st =
      p.stock <= 0
        ? "Out of stock"
        : p.stock <= 3
        ? `Only ${p.stock} left`
        : "In stock";
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">
      <div class="ppk-detail-layout">
        <div>
          <button class="ppk-back-link" data-nav="/">← Back to showroom</button>
          <div class="ppk-gallery-main">
            <img src="${escapeHtml(active)}" alt="${escapeHtml(p.name)}" />
            ${
              imgs.length > 1
                ? `<button class="ppk-gallery-arrow ppk-gallery-prev" id="gallery-prev" aria-label="Previous image">‹</button><button class="ppk-gallery-arrow ppk-gallery-next" id="gallery-next" aria-label="Next image">›</button><span class="ppk-gallery-count">${
                    state.galleryIndex + 1
                  } / ${imgs.length}</span>`
                : ""
            }
          </div>
          ${
            imgs.length > 1
              ? `<div class="ppk-thumbs">${imgs
                  .map(
                    (img, i) =>
                      `<button class="ppk-thumb ${
                        i === state.galleryIndex ? "active" : ""
                      }" data-gallery-index="${i}" aria-label="View image ${
                        i + 1
                      }"><img src="${escapeHtml(img)}" alt="" onerror="this.parentNode.hidden=true" /></button>`
                  )
                  .join("")}</div>`
              : ""
          }
          <div class="ppk-spec-section">
            <div class="ppk-section-head"><h2>Specifications</h2></div>
            <div class="ppk-spec-grid">${Object.entries(p.specs || {})
              .map(
                ([k, v]) =>
                  `<div class="ppk-spec-tile"><span>${escapeHtml(
                    k
                  )}</span><span>${escapeHtml(v)}</span></div>`
              )
              .join("")}</div>
          </div>
        </div>
        <div>
          <div class="ppk-detail-brand">${escapeHtml(
            p.brand
          )} · ${escapeHtml(p.category)}</div>
          <h1 class="ppk-detail-title">${escapeHtml(p.name)}</h1>
          <div class="ppk-stock-line"><span class="ppk-stock-dot ${sc}"></span>${st}</div>
          <div class="ppk-detail-price">${money(p.price)}</div>
          <p class="ppk-detail-description">${escapeHtml(p.description)}</p>
          ${renderCover(p)}
          <div class="ppk-detail-actions">
            <div class="ppk-qty">
              <button id="qty-dec" aria-label="Decrease">−</button>
              <input id="qty-input" type="number" min="1" max="${Math.max(
                1,
                p.stock
              )}" value="1" />
              <button id="qty-inc" aria-label="Increase">+</button>
            </div>
            <button class="ppk-btn ppk-btn-primary" id="add-to-cart-btn" ${
              p.stock <= 0 ? "disabled" : ""
            }>${p.stock <= 0 ? "Out of stock" : "Add to cart"}</button>
            <button class="ppk-btn ppk-btn-dark" id="buy-now-btn" ${
              p.stock <= 0 ? "disabled" : ""
            }>Buy now</button>
            <label class="ppk-card-compare" style="position:static"><input type="checkbox" data-compare-toggle="${escapeHtml(
              p.id
            )}" ${isComparing(p.id) ? "checked" : ""} />Add to compare</label>
          </div>
          ${renderDelivery()}
          <div class="ppk-service-points">
            <span>${icon("truck")} ${rates().some((r) => r.fee) ? "Countrywide delivery" : "Free delivery"}</span>
            <span>${icon("shield")} ${p.warranty ? `Warranty: ${escapeHtml(p.warranty)}` : "Genuine warranty"}</span>
            <span>${icon("chat")} Chat support</span>
            <span>${icon("card")} M-Pesa${codOn() ? " or pay on delivery" : " or offline"}</span>
          </div>
          ${renderAssistant()}
        </div>
      </div>
      <section class="ppk-section" id="reviews" hidden></section>
      ${renderVideos(p.id)}
      <section class="ppk-section">
        <div class="ppk-section-head"><h2>Similar laptops</h2></div>
        <div id="similar-grid" class="ppk-similar-grid"></div>
      </section>
    </main>`;
  }

  function renderCover(p) {
    if (!p.condition && !p.warranty && !p.conditionNote) return "";
    return `<div class="ppk-cover">${p.condition ? `<p><b>Condition:</b> ${escapeHtml(p.condition)}</p>` : ""}${p.warranty ? `<p><b>Warranty:</b> ${escapeHtml(p.warranty)}</p>` : ""}${p.conditionNote ? `<p>${escapeHtml(p.conditionNote)}</p>` : ""}</div>`;
  }

  // "County | fee | time" lines from the admin.
  const rates = () => String(site().deliveryRates || "").split("\n").map((line) => {
    const [county = "", fee = "", time = ""] = line.split("|").map((c) => c.trim());
    return { county, fee: Number(fee.replace(/[^\d]/g, "")) || 0, time };
  }).filter((r) => r.county);
  const rate = () => rates().find((r) => r.county === state.county);
  const rateText = (r) => (r ? `${r.fee ? money(r.fee) : "Free"}${r.time ? ` · ${r.time}` : ""}` : "");
  const countySelect = () => `<select class="ppk-field" data-county aria-label="Delivery county" name="county"><option value="">Choose your county</option>${rates().map((r) => `<option ${r.county === state.county ? "selected" : ""}>${escapeHtml(r.county)}</option>`).join("")}</select>`;

  function renderDelivery() {
    if (!rates().length) return "";
    return `<div class="ppk-delivery"><b>Delivery cost and time</b>${countySelect()}<p data-rate>${escapeHtml(rateText(rate()))}</p></div>`;
  }

  async function loadReviews() {
    const id = state.productId;
    try {
      const list = await api(`/api/products/${encodeURIComponent(id)}/reviews`);
      const box = document.querySelector("#reviews");
      if (!box || id !== state.productId) return;
      const stars = (n) => `<span class="ppk-stars" role="img" aria-label="${n} out of 5">${"★".repeat(n)}${"☆".repeat(5 - n)}</span>`;
      const average = list.length ? list.reduce((s, r) => s + r.rating, 0) / list.length : 0;
      box.innerHTML = `<div class="ppk-section-head"><h2>Buyer reviews</h2></div>${list.length
        ? `<p><b>${average.toFixed(1)} out of 5</b> from ${list.length} buyer${list.length === 1 ? "" : "s"}</p>${list.map((r) => `<div class="ppk-review">${stars(r.rating)} <b>${escapeHtml(r.name)}</b><p>${escapeHtml(r.text)}</p></div>`).join("")}`
        : `<p>No reviews yet.</p>`}<p>Bought this laptop? <a href="/track">Review it from your order</a>.</p>`;
      box.hidden = false;
    } catch {}
  }

  function renderAssistant() {
    const msgs = state.assistantMessages;
    return `<div class="ppk-assistant">
      <div class="ppk-assistant-head">
        <div class="ppk-assistant-avatar">AI</div>
        <div><h3>Ask about this laptop</h3><p>Answers based only on product details above.</p></div>
      </div>
      <div class="ppk-assistant-messages" id="assistant-messages">${
        msgs.length
          ? msgs
              .map(
                (m) =>
                  `<div class="ppk-assistant-message ${
                    m.role === "user" ? "user" : ""
                  } ${m.error ? "error" : ""}">${escapeHtml(m.text)}</div>`
              )
              .join("")
          : `<div class="ppk-assistant-message">Hi! Ask me anything about this laptop's specs, battery, or suitability.</div>`
      }</div>
      <form class="ppk-assistant-form" id="assistant-form">
        <textarea id="assistant-input" placeholder="e.g. Is this good for video editing?" ${
          state.assistantLoading ? "disabled" : ""
        }></textarea>
        <button class="ppk-btn ppk-btn-primary" type="submit" ${
          state.assistantLoading ? "disabled" : ""
        }>${state.assistantLoading ? "…" : "Ask"}</button>
      </form>
    </div>`;
  }

  // ============================================================
  // COMPARE PAGE
  // ============================================================
  function renderComparePage() {
    const items = state.compare
      .map((id) => state.products.find((p) => p.id === id))
      .filter(Boolean);
    if (!items.length) {
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container ppk-compare-page"><div class="ppk-empty"><h3>Nothing to compare yet</h3><p>Select laptops from the showroom to compare them side by side.</p><button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px">Browse laptops</button></div></main>`;
    }
    const keys = Array.from(
      new Set(items.flatMap((p) => Object.keys(p.specs || {})))
    );
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container ppk-compare-page">
      <div class="ppk-section-head"><h2>Compare laptops</h2><button class="ppk-btn ppk-btn-sm" data-compare-clear>Clear all</button></div>
      <div class="ppk-compare-grid">${items
        .map(
          (p) =>
            `<div class="ppk-compare-card"><img src="${escapeHtml(
              safeImage(p.images?.[0])
            )}" alt="${escapeHtml(
              p.name
            )}" /><h3>${escapeHtml(p.name)}</h3><div class="ppk-compare-price">${money(
              p.price
            )}</div><div class="ppk-order-meta">${escapeHtml(
              p.brand
            )} · ${escapeHtml(
              p.category
            )}</div><button class="ppk-compare-remove" data-compare-remove="${escapeHtml(
              p.id
            )}">Remove</button></div>`
        )
        .join("")}</div>
      <div class="ppk-compare-table-wrap">
        <table class="ppk-compare-table">
          <thead><tr><th>Spec</th>${items
            .map((p) => `<th>${escapeHtml(p.name)}</th>`)
            .join("")}</tr></thead>
          <tbody>
            <tr><th>Price</th>${items
              .map((p) => `<td><strong>${money(p.price)}</strong></td>`)
              .join("")}</tr>
            <tr><th>Stock</th>${items
              .map((p) =>
                p.stock > 0 ? `<td>${p.stock} in stock</td>` : `<td>Out of stock</td>`
              )
              .join("")}</tr>
            <tr><th>Condition</th>${items.map((p) => `<td>${escapeHtml(p.condition || "Ask us")}</td>`).join("")}</tr>
            <tr><th>Warranty</th>${items.map((p) => `<td>${escapeHtml(p.warranty || "Ask us")}</td>`).join("")}</tr>
            <tr><th>Category</th>${items
              .map((p) => `<td>${escapeHtml(p.category)}</td>`)
              .join("")}</tr>
            ${keys
              .map(
                (k) =>
                  `<tr><th>${escapeHtml(k)}</th>${items
                    .map(
                      (p) => `<td>${escapeHtml(p.specs?.[k] ?? "—")}</td>`
                    )
                    .join("")}</tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="ppk-ai-compare">
        <h2>🤖 AI comparison</h2>
        <p>Let our AI summarise the differences and recommend the best fit for your needs.</p>
        <button class="ppk-btn ppk-btn-primary" id="ai-compare-btn" ${
          state.aiCompareLoading ? "disabled" : ""
        }>${state.aiCompareLoading ? "Analysing…" : "Ask AI to compare"}</button>
        ${
          state.aiCompareOutput
            ? `<div class="ppk-ai-compare-output">${escapeHtml(
                state.aiCompareOutput
              )}</div>`
            : ""
        }
        ${
          state.aiCompareError
            ? `<div class="ppk-ai-compare-output error">${escapeHtml(
                state.aiCompareError
              )}</div>`
            : ""
        }
      </div>
    </main>`;
  }

  // ============================================================
  // CHECKOUT
  // ============================================================
  const codOn = () => site().codEnabled !== "no";

  function statusBox() {
    let last = "";
    try { last = localStorage.getItem(LAST_ORDER_KEY) || ""; } catch {}
    return `<div class="ppk-trackstrip ppk-statusbox"><span><b>Already ordered?</b> ${last ? `Your last order: ${escapeHtml(last)}` : "Use your order reference or phone number to see its status."}</span><button type="button" class="ppk-btn ppk-btn-primary" data-track="${escapeHtml(last)}">${icon("truck")} Confirm order status</button></div>`;
  }

  // Shows the status pop-up once per order: after ordering, or when M-Pesa payment is confirmed.
  let statusShownFor = "";
  function showOrderStatus() {
    const o = state.orderResult;
    if (!o || statusShownFor === o.reference) return;
    statusShownFor = o.reference;
    window.ppkTrack?.(o.reference);
  }

  function renderCheckout() {
    const items = state.cart
      .map((ci) => {
        const p = state.products.find((x) => x.id === ci.productId);
        return p ? { ...ci, product: p } : null;
      })
      .filter(Boolean);
    const total = items.reduce((s, i) => s + i.product.price * i.quantity, 0);
    if (!items.length && !state.orderResult) {
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container"><div class="ppk-empty" style="margin:40px 0"><h3>Your cart is empty</h3><p>Add a laptop to continue to checkout.</p><button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px">Browse laptops</button></div>${statusBox()}</main>`;
    }
    if (state.orderResult) return renderOrderSuccess();
    const mpesa = state.settings.mpesaEnabled;
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">
      ${statusBox()}
      <div class="ppk-checkout-layout">
        <section class="ppk-panel">
          <h2>Guest checkout</h2>
          <p class="ppk-panel-copy">No account needed. We'll send your receipt to your email.</p>
          <form id="checkout-form" novalidate>
            <div class="ppk-form-grid">
              <label class="ppk-label">Full name<input class="ppk-field" name="name" required autocomplete="name" /></label>
              <label class="ppk-label">Email<input class="ppk-field" name="email" type="email" required autocomplete="email" /></label>
              <label class="ppk-label">Phone (M-Pesa)<input class="ppk-field" name="phone" required autocomplete="tel" placeholder="07xx xxx xxx" /></label>
              <label class="ppk-label">Delivery address<input class="ppk-field" name="deliveryAddress" required autocomplete="street-address" /></label>
              <label class="ppk-label ppk-label-full">Phone number to track this order (optional)<input class="ppk-field" name="trackingPhone" inputmode="tel" placeholder="Leave empty to use the phone number above" /></label>
              ${rates().length ? `<label class="ppk-label ppk-label-full">County${countySelect()}</label>` : ""}
              <div class="ppk-label ppk-label-full">
                Payment method
                <div class="ppk-payment-methods">
                  <label class="ppk-payment-option"><input type="radio" name="paymentMethod" value="mpesa" ${
                    mpesa ? "checked" : "disabled"
                  } /><span><strong>M-Pesa</strong><small>${
      mpesa ? "Pay now via STK push." : "Not configured by store."
    }</small></span></label>
                  ${codOn() ? `<label class="ppk-payment-option"><input type="radio" name="paymentMethod" value="cod" ${mpesa ? "" : "checked"} /><span><strong>Payment on delivery</strong><small>${escapeHtml(site().codNote || "")}</small></span></label>` : ""}
                  <label class="ppk-payment-option"><input type="radio" name="paymentMethod" value="offline" ${
                    mpesa || codOn() ? "" : "checked"
                  } /><span><strong>Bank transfer or other</strong><small>We'll contact you with payment details.</small></span></label>
                </div>
              </div>
            </div>
            ${
              state.paymentMessage
                ? `<div class="ppk-notice ${
                    state.paymentStatus === "paid"
                      ? "success"
                      : state.paymentStatus === "failed"
                      ? "error"
                      : "info"
                  }">${escapeHtml(state.paymentMessage)}</div>`
                : ""
            }
            <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">
              <button class="ppk-btn ppk-btn-primary" type="submit" ${
                state.checkoutSubmitting ? "disabled" : ""
              }>${state.checkoutSubmitting ? "Placing order…" : "Place order"}</button>
              <button class="ppk-btn" type="button" data-nav="/">Keep shopping</button>
            </div>
          </form>
        </section>
        <section class="ppk-panel">
          <h2>Order summary</h2>
          <p class="ppk-panel-copy">${items.length} item${
      items.length === 1 ? "" : "s"
    }</p>
          ${items
            .map(
              (i) =>
                `<div class="ppk-order-line"><img src="${escapeHtml(
                  safeImage(i.product.images?.[0])
                )}" alt="" /><div><h3>${escapeHtml(
                  i.product.name
                )}</h3><div class="ppk-order-meta">${escapeHtml(
                  i.product.brand
                )} · Qty ${i.quantity}</div><div class="ppk-order-meta"><button class="ppk-btn ppk-btn-sm" data-cart-dec="${escapeHtml(
                  i.productId
                )}">−</button><button class="ppk-btn ppk-btn-sm" data-cart-inc="${escapeHtml(
                  i.productId
                )}">+</button><button class="ppk-btn ppk-btn-sm ppk-btn-danger" data-cart-remove="${escapeHtml(
                  i.productId
                )}">Remove</button></div></div><div class="ppk-order-price">${money(
                  i.product.price * i.quantity
                )}</div></div>`
            )
            .join("")}
          ${rates().length ? `<div class="ppk-order-meta">Delivery: <span data-rate>${escapeHtml(rateText(rate()) || "choose your county")}</span></div>` : ""}
          <div class="ppk-order-total"><span>Total</span><span data-total="${total}">${money(total + (rate()?.fee || 0))}</span></div>
        </section>
      </div>
    </main>`;
  }

    function renderOrderSuccess() {
    const o = state.orderResult;
    const paid = o.paymentStatus === "paid";
    const pending =
      o.paymentStatus === "pending" || o.paymentStatus === "starting";
    const receipt = state.receiptData;

    const receiptBlock = paid && receipt
      ? `<div class="ppk-receipt">
          <div class="ppk-receipt-head">
            <div>
              <h3>Your receipt</h3>
              <p class="ppk-receipt-sub">Verification code <b>${escapeHtml(receipt.verificationCode)}</b></p>
            </div>
            <span class="ppk-status-pill ppk-status-paid">PAID</span>
          </div>
          <div class="ppk-receipt-row"><span>Receipt number</span><strong>${escapeHtml(receipt.reference)}</strong></div>
          <div class="ppk-receipt-row"><span>Amount paid</span><strong>KES ${Number(receipt.total).toLocaleString("en-KE")}</strong></div>
          <div class="ppk-receipt-row"><span>Date</span><strong>${escapeHtml(new Date(receipt.createdAt).toLocaleString("en-KE"))}</strong></div>
          <div class="ppk-receipt-row"><span>M-Pesa receipt</span><strong>${escapeHtml(receipt.mpesaReceipt || "—")}</strong></div>
          <div class="ppk-receipt-actions">
            <a class="ppk-btn ppk-btn-primary" href="${escapeHtml(receipt.receiptUrl)}" target="_blank" rel="noopener">
              📄 Download PDF receipt
            </a>
            <a class="ppk-btn" href="${escapeHtml(receipt.verificationUrl)}" target="_blank" rel="noopener">
              🔍 Verify online
            </a>
          </div>
        </div>`
      : "";

    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">
      <section class="ppk-panel" style="margin:36px auto;max-width:680px;text-align:center">
        <h2>Thank you, ${escapeHtml(o.name)}!</h2>
        <p class="ppk-panel-copy">Keep your order reference: <strong>${escapeHtml(o.reference)}</strong></p>
        <p class="ppk-panel-copy">You can also track it with ${escapeHtml(o.trackingPhone || "your phone number")}.</p>
        <p style="margin:0 0 14px"><button type="button" class="ppk-btn ppk-btn-primary ppk-btn-block" data-track="${escapeHtml(o.reference)}">${icon("truck")} Confirm order status</button></p>
        <div class="ppk-notice ${
          paid ? "success" : pending ? "info" : ""
        }">${
      paid
        ? "Payment confirmed. Your receipt is ready to download."
        : pending
        ? "We're waiting for your M-Pesa payment. Approve the prompt on your phone, then tap Check payment status."
        : o.paymentMethod === "cod"
        ? `Your order is received. Pay ${money(o.total)} when your laptop is delivered.`
        : "Your order is received. Please complete payment to confirm delivery."
    }</div>
        ${
          o.paymentMethod === "mpesa" && !paid
            ? `<div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
                <button class="ppk-btn ppk-btn-primary" id="pay-now-btn">${
                  state.paymentStatus === "starting"
                    ? "Sending prompt…"
                    : "Pay with M-Pesa"
                }</button>
                <button class="ppk-btn" id="check-payment-btn">Check payment status</button>
              </div>`
            : ""
        }
        ${receiptBlock}
        <div class="ppk-success-actions"><button class="ppk-btn" data-nav="/">Continue shopping</button></div>
      </section>
    </main>`;
  }
  // ============================================================
  // RENDER
  // ============================================================
  function render() {
    stopHeroTimer();
    let title = (site().seoTitle || site().storeName || "").replaceAll("{store}", site().storeName).replaceAll("{location}", site().location);
    if (state.route === "/checkout") {
      app.innerHTML = renderCheckout();
      title = `Checkout | ${site().storeName}`;
    } else if (state.route === "/compare") {
      app.innerHTML = renderComparePage();
      title = `Compare | ${site().storeName}`;
    } else if (state.route.startsWith("/product/")) {
      app.innerHTML = renderDetail();
      if (state.selectedProduct) title = `${state.selectedProduct.name} Price in Kenya | ${site().storeName}`;
      loadReviews();
      loadSimilarProducts();
      scrollAssistantToBottom();
    } else {
      app.innerHTML = renderHome();
      const name = state.activeBrand || state.category;
      if (name) title = `${name} Laptops in Kenya | ${site().storeName}`;
      if (state.maxPrice) title = `Laptops under ${money(state.maxPrice)} in Kenya | ${site().storeName}`;
      startHeroTimer();
    }
    document.title = title;
    const written = document.querySelector("#seo-content");
    if (written) written.hidden = state.route !== "/";
    document.querySelector("#footer-root").innerHTML = renderFooter() + renderOverlays();
    renderModal();
    showAd();
    attachCommonListeners();
  }

  // One ad unit that stays put between page content and footer, so it is never reloaded by re-rendering.
  let adRequested = false;
  function showAd() {
    const slot = document.querySelector("#ad-slot");
    if (!slot) return;
    slot.hidden = ["/checkout", "/compare"].includes(state.route);
    if (!slot.hidden && !adRequested) {
      adRequested = true;
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    }
  }

  // ============================================================
  // DATA
  // ============================================================
  async function loadInitial() {
    try {
      const [products, settings, brands, categories, videos] = await Promise.all([
        api("/api/products"),
        api("/api/settings"),
        api("/api/brands"),
        api("/api/categories"),
        api("/api/videos"),
      ]);
      state.categories = categories;
      state.videos = videos;
      state.products = products;
      state.settings = settings;
      state.brands = brands;
      applyAccentColor(settings.accentColor || "#0b7a55");
      applyFilters();
      trackVisit(location.pathname);
      try {
        const imp = await api("/api/admin/impersonate/status");
        state.impersonating = Boolean(imp.impersonating);
        state.impersonationVisitorId = imp.visitorId;
      } catch {}
    } catch (err) {
      console.error(err);
      app.innerHTML = `<div class="page-loading"><span>Could not load the showroom. Please refresh.</span></div>`;
      return;
    }
    handleRoute();
  }

  async function loadProductDetail() {
    try {
      state.selectedProduct = await api(
        `/api/products/${encodeURIComponent(state.productId)}`
      );
      state.galleryIndex = 0;
      state.assistantMessages = [];
      render();
    } catch {
      state.selectedProduct = null;
      render();
    }
  }

  async function loadSimilarProducts() {
    if (!state.productId) return;
    try {
      const similar = await api(
        `/api/products/${encodeURIComponent(state.productId)}/similar`
      );
      const grid = document.querySelector("#similar-grid");
      if (grid) {
        grid.innerHTML = similar.length
          ? similar.map(renderProductCard).join("")
          : `<div class="ppk-empty">No similar laptops found.</div>`;
      }
    } catch {}
  }

  function applyFilters() {
    const words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
    const c = state.category.toLowerCase();
    const b = state.activeBrand.toLowerCase();
    const [, , min, max] = BUDGETS.find(([id]) => id === state.budget);
    state.filteredProducts = state.products.filter((p) => {
      // Every word must appear; "16GB" also matches "16 GB".
      const h = [p.name, p.brand, p.category, p.description, ...Object.values(p.specs || {})].join(" ").toLowerCase();
      const tight = h.replace(/\s+/g, "");
      return (
        words.every((w) => h.includes(w) || tight.includes(w)) &&
        (!c || (p.category || "").toLowerCase() === c) &&
        (!b || (p.brand || "").toLowerCase() === b) &&
        p.price >= min && (max === Infinity || p.price < max) && (!state.maxPrice || p.price <= state.maxPrice)
      );
    });
    if (state.sort !== "featured") state.filteredProducts.sort((x, y) => (state.sort === "low" ? x.price - y.price : y.price - x.price));
    state.gridTitle = words.length || c || b || state.budget ? "Matching laptops" : (site().productsTitle || "Laptops for sale");
  }

  function applyAccentColor(color) {
    if (/^#[0-9a-fA-F]{6}$/.test(color)) {
      document.documentElement.style.setProperty("--ppk-accent", color);
      document.documentElement.style.setProperty("--accent", color);
    }
  }

  async function trackVisit(path, kind = "view", detail = "") {
    try {
      await api("/api/track", {
        method: "POST",
        keepalive: true,
        body: JSON.stringify({ visitorId: state.visitorId, path, kind, detail, referrer: document.referrer,
          screen: `${screen.width}x${screen.height}`, language: navigator.language }),
      });
    } catch {}
  }

  function scrollAssistantToBottom() {
    const b = document.querySelector("#assistant-messages");
    if (b) b.scrollTop = b.scrollHeight;
  }

  // ============================================================
  // LISTENERS
  // ============================================================
  let attached = false;

  function attachCommonListeners() {
    if (attached) return;
    attached = true;
    document.addEventListener("click", handleClick);
    document.addEventListener("submit", handleSubmit);
    document.addEventListener("input", handleInput);
    document.addEventListener("change", handleChange);
  }

  function handleChange(e) {
    if (e.target.matches("[data-county]")) {
      state.county = e.target.value;
      document.querySelectorAll("[data-rate]").forEach((el) => (el.textContent = rateText(rate())));
      const total = document.querySelector("[data-total]");
      if (total) total.textContent = money(Number(total.dataset.total) + (rate()?.fee || 0));
      return;
    }
    if (e.target.id === "sort-select") {
      state.sort = e.target.value;
      applyFilters();
      updateListing();
      return;
    }
    const c = e.target.closest("[data-compare-toggle]");
    if (c) {
      e.stopPropagation();
      toggleCompare(c.dataset.compareToggle);
    }
  }

  let searchTimer;
  let lastSearch = "";
  function trackSearch() {
    clearTimeout(searchTimer);
    const term = state.search.trim();
    if (term.length > 1 && term !== lastSearch) trackVisit(location.pathname, "search", (lastSearch = term));
  }

  function handleClick(e) {
    const wa = e.target.closest('a[href*="wa.me"]');
    if (wa) trackVisit(location.pathname, "whatsapp", new URL(wa.href).searchParams.get("text") || "");
    const newTab = e.ctrlKey || e.metaKey || e.shiftKey;
    const brandLink = e.target.closest("[data-brand]");
    if (brandLink && !newTab) {
      e.preventDefault();
      openBrand(brandLink.dataset.brand);
      return;
    }
    if (e.target.closest("[data-close-modal]")) {
      closeBrand();
      return;
    }
    document.querySelectorAll(".ppk-allcats[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    const save = e.target.closest("[data-save]");
    if (save) {
      toggleSaved(save.dataset.save);
      return;
    }
    if (e.target.closest("[data-saved]")) {
      openBrand("__saved");
      return;
    }
    const buy = e.target.closest("[data-buy]");
    if (buy) {
      const id = buy.dataset.buy;
      if (!state.cart.some((i) => i.productId === id)) addToCart(id);
      state.brandModal = "";
      state.cartDrawerOpen = false;
      history.replaceState({}, "");
      renderModal();
      navigate("/checkout");
      return;
    }
    if (e.target.closest("[data-top]")) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const add = e.target.closest("[data-add]");
    if (add) {
      addToCart(add.dataset.add);
      return;
    }
    if (e.target.closest("[data-modal-cart]")) {
      state.brandModal = "";
      history.replaceState({}, "");
      state.cartDrawerOpen = true;
      render();
      return;
    }
    const budget = e.target.closest("[data-budget]");
    if (budget) {
      state.budget = budget.dataset.budget;
      applyFilters();
      updateListing();
      return;
    }
    if (e.target.closest("[data-close-online]")) {
      state.onlineDismissed = true;
      e.target.closest(".ppk-weonline").remove();
      return;
    }
    if (e.target.closest("[data-reset]")) {
      state.search = state.category = state.activeBrand = state.budget = "";
      applyFilters();
      render();
      return;
    }
    if (e.target.closest("[data-report]")) {
      e.preventDefault();
      openReport();
      return;
    }
    const fab = e.target.closest("#contact-fab-toggle");
    if (fab) {
      state.contactFabOpen = !state.contactFabOpen;
      render();
      return;
    }
    if (!e.target.closest("#contact-fab") && state.contactFabOpen) {
      state.contactFabOpen = false;
      render();
      return;
    }
    if (e.target.closest("#stop-impersonation-btn")) {
      stopImpersonation();
      return;
    }

    if (e.target.closest("#open-cart-btn")) {
      state.cartDrawerOpen = true;
      render();
      return;
    }
    if (
      e.target.closest("#close-cart-btn") ||
      e.target.closest("#cart-backdrop")
    ) {
      state.cartDrawerOpen = false;
      render();
      return;
    }
    if (e.target.closest("#drawer-checkout-btn")) {
      state.cartDrawerOpen = false;
      navigate("/checkout");
      return;
    }

    const cmpRm = e.target.closest("[data-compare-remove]");
    if (cmpRm) {
      e.preventDefault();
      toggleCompare(cmpRm.dataset.compareRemove);
      return;
    }
    if (e.target.closest("[data-compare-clear]")) {
      e.preventDefault();
      clearCompare();
      return;
    }
    if (e.target.closest("#ai-compare-btn")) {
      runAiCompare();
      return;
    }

    const nav = e.target.closest("[data-nav]");
    if (nav) {
      if (newTab) return;
      e.preventDefault();
      if (state.brandModal) {
        state.brandModal = "";
        history.replaceState({}, "");
      }
      navigate(nav.dataset.nav);
      return;
    }
    const scroll = e.target.closest("[data-scroll]");
    if (scroll) {
      e.preventDefault();
      document
        .getElementById(scroll.dataset.scroll)
        ?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const cat = e.target.closest("[data-category]");
    if (cat) {
      e.preventDefault();
      state.category = cat.dataset.category || "";
      applyFilters();
      updateListing();
      return;
    }

    const heroDot = e.target.closest("[data-hero-dot]");
    if (heroDot) {
      state.heroIndex = Number(heroDot.dataset.heroDot);
      updateHeroCarousel();
      stopHeroTimer();
      startHeroTimer();
      return;
    }
    if (e.target.closest("#hero-prev")) {
      state.heroIndex =
        (state.heroIndex - 1 + slides().length) % slides().length;
      updateHeroCarousel();
      stopHeroTimer();
      startHeroTimer();
      return;
    }
    if (e.target.closest("#hero-next")) {
      state.heroIndex = (state.heroIndex + 1) % slides().length;
      updateHeroCarousel();
      stopHeroTimer();
      startHeroTimer();
      return;
    }

    if (e.target.closest("#add-to-cart-btn")) {
      addToCart(
        state.productId,
        Number(document.querySelector("#qty-input")?.value || 1)
      );
      return;
    }
    if (e.target.closest("#buy-now-btn")) {
      addToCart(
        state.productId,
        Number(document.querySelector("#qty-input")?.value || 1)
      );
      navigate("/checkout");
      return;
    }
    if (e.target.closest("#qty-dec")) {
      const i = document.querySelector("#qty-input");
      i.value = Math.max(1, Number(i.value) - 1);
      return;
    }
    if (e.target.closest("#qty-inc")) {
      const i = document.querySelector("#qty-input");
      i.value = Math.min(Number(i.max || 99), Number(i.value) + 1);
      return;
    }
    if (e.target.closest("#gallery-prev")) {
      const im = state.selectedProduct.images || [];
      state.galleryIndex = (state.galleryIndex - 1 + im.length) % im.length;
      render();
      return;
    }
    if (e.target.closest("#gallery-next")) {
      const im = state.selectedProduct.images || [];
      state.galleryIndex = (state.galleryIndex + 1) % im.length;
      render();
      return;
    }
    const th = e.target.closest("[data-gallery-index]");
    if (th) {
      state.galleryIndex = Number(th.dataset.galleryIndex);
      render();
      return;
    }

    const dec = e.target.closest("[data-cart-dec]");
    if (dec) {
      const it = state.cart.find((i) => i.productId === dec.dataset.cartDec);
      if (it) updateCartQty(it.productId, it.quantity - 1);
      return;
    }
    const inc = e.target.closest("[data-cart-inc]");
    if (inc) {
      const it = state.cart.find((i) => i.productId === inc.dataset.cartInc);
      if (it) updateCartQty(it.productId, it.quantity + 1);
      return;
    }
    const rm = e.target.closest("[data-cart-remove]");
    if (rm) {
      removeFromCart(rm.dataset.cartRemove);
      return;
    }
    if (e.target.closest("#pay-now-btn")) {
      payWithMpesa();
      return;
    }
    if (e.target.closest("#check-payment-btn")) {
      checkPaymentStatus();
      return;
    }

  }

  function handleSubmit(e) {
    if (e.target.id === "report-form") {
      e.preventDefault();
      sendReport(e.target);
      return;
    }
    if (e.target.id === "search-form") {
      e.preventDefault();
      state.search = document.querySelector("#search-input").value.trim();
      applyFilters();
      trackSearch();
      if (state.search && !state.filteredProducts.length) report("search", `No results for “${state.search}”`);
      if (state.route !== "/") navigate("/");
      else {
        render();
        document
          .getElementById("products")
          ?.scrollIntoView({ behavior: "smooth" });
      }
      return;
    }
    if (e.target.id === "checkout-form") {
      e.preventDefault();
      submitOrder(e.target);
      return;
    }
    if (e.target.id === "assistant-form") {
      e.preventDefault();
      askAssistant();
      return;
    }
  }

  function handleInput(e) {
    if (e.target.id === "search-input") {
      state.search = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(trackSearch, 1500); // wait until they stop typing
      if (state.route === "/") {
        applyFilters();
        updateListing();
      }
    }
  }

  function updateListing() {
    const bar = document.querySelector("#filterbar");
    const grid = document.querySelector("#products");
    const extras = document.querySelector("#home-extras");
    if (extras) extras.hidden = isFiltering();
    if (bar) bar.outerHTML = renderFilterbar();
    if (grid) grid.outerHTML = renderProductGrid(state.filteredProducts, state.gridTitle);
  }

  // ============================================================
  // AI COMPARE
  // ============================================================
  async function runAiCompare() {
    const items = state.compare
      .map((id) => state.products.find((p) => p.id === id))
      .filter(Boolean);
    if (!items.length) {
      toast("Add at least one laptop to compare.", "error");
      return;
    }
    state.aiCompareLoading = true;
    state.aiCompareOutput = "";
    state.aiCompareError = "";
    render();
    try {
      const res = await api("/api/assistant/compare", {
        method: "POST",
        body: JSON.stringify({ productIds: items.map((p) => p.id) }),
      });
      state.aiCompareOutput = res.reply || "";
    } catch (err) {
      state.aiCompareError = err.message || "Could not compare right now.";
    }
    state.aiCompareLoading = false;
    render();
  }

  // ============================================================
  // CHECKOUT
  // ============================================================
  async function submitOrder(form) {
    if (state.checkoutSubmitting) return;
    const d = Object.fromEntries(new FormData(form).entries());
    if (!state.cart.length) {
      toast("Your cart is empty.", "error");
      return;
    }
    state.checkoutSubmitting = true;
    render();
    try {
      const order = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          name: d.name,
          email: d.email,
          phone: d.phone,
          trackingPhone: d.trackingPhone,
          deliveryAddress: d.deliveryAddress,
          paymentMethod: d.paymentMethod,
          county: state.county,
          items: state.cart.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
          })),
        }),
      });
      state.orderResult = order;
      trackVisit("/checkout", "order", order.reference);
      state.paymentStatus = order.paymentStatus;
      state.paymentMessage =
        order.paymentMethod === "mpesa"
          ? "Order placed. Tap 'Pay with M-Pesa' to receive the STK prompt."
          : order.paymentMethod === "cod"
          ? "Order placed. Pay when your laptop is delivered."
          : "Order placed. We'll contact you for offline payment.";
      try { localStorage.setItem(LAST_ORDER_KEY, order.reference); } catch {}
      clearCart();
      state.checkoutSubmitting = false;
      render();
      if (order.paymentMethod !== "mpesa") showOrderStatus();
    } catch (err) {
      state.checkoutSubmitting = false;
      toast(err.message || "Could not place order.", "error");
      render();
    }
  }

  async function payWithMpesa() {
    if (!state.orderResult) return;
    state.paymentStatus = "starting";
    state.paymentMessage = "Sending M-Pesa prompt…";
    render();
    try {
      const res = await api("/api/payments/mpesa", {
        method: "POST",
        body: JSON.stringify({ reference: state.orderResult.reference }),
      });
      state.paymentStatus = res.paymentStatus;
      state.paymentMessage =
        res.message ||
        (res.paymentStatus === "paid"
          ? "Payment confirmed."
          : "Check your phone and approve the M-Pesa prompt.");
      state.orderResult.paymentStatus = res.paymentStatus;
      render();
      if (res.paymentStatus !== "paid") pollPaymentStatus();
      else loadReceiptData();
    } catch (err) {
      state.paymentStatus = "failed";
      state.paymentMessage = err.message || "Could not start M-Pesa payment.";
      render();
    }
  }

  async function checkPaymentStatus() {
    if (!state.orderResult) return;
    try {
      const res = await api(
        `/api/orders/${encodeURIComponent(state.orderResult.reference)}/payment`
      );
      state.paymentStatus = res.paymentStatus;
      state.orderResult.paymentStatus = res.paymentStatus;
      state.paymentMessage =
        res.paymentStatus === "paid"
          ? "Payment confirmed. Your receipt is ready."
          : res.paymentStatus === "failed"
          ? "Payment failed. You can try again."
          : "Still waiting for confirmation. Approve the prompt on your phone.";
      if (res.paymentStatus === "paid") {
        loadReceiptData();
      }
      render();
    } catch (err) {
      toast(err.message || "Could not check payment status.", "error");
    }
  }

    let pollTimer = null;
  function pollPaymentStatus() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      if (!state.orderResult) return clearInterval(pollTimer);
      try {
        const res = await api(
          `/api/orders/${encodeURIComponent(
            state.orderResult.reference
          )}/payment`
        );
        state.paymentStatus = res.paymentStatus;
        state.orderResult.paymentStatus = res.paymentStatus;
        if (res.paymentStatus === "paid") {
          clearInterval(pollTimer);
          state.paymentMessage = "Payment confirmed. Your receipt is ready.";
          loadReceiptData();
          render();
        } else if (res.paymentStatus === "failed") {
          clearInterval(pollTimer);
          state.paymentMessage = "Payment failed. You can try again.";
          render();
        }
      } catch {}
    }, 5000);
  }
  async function loadReceiptData() {
    if (!state.orderResult) return;
    showOrderStatus();
    state.receiptLoading = true;
    render();
    try {
      state.receiptData = await api(
        `/api/orders/${encodeURIComponent(state.orderResult.reference)}/receipt-data`
      );
    } catch (err) {
      toast(err.message || "Could not load receipt.", "error");
    }
    state.receiptLoading = false;
    render();
  }
  // ============================================================
  // ASSISTANT
  // ============================================================
  async function askAssistant() {
    const input = document.querySelector("#assistant-input");
    const msg = (input?.value || "").trim();
    if (!msg || state.assistantLoading) return;
    state.assistantMessages.push({ role: "user", text: msg });
    state.assistantLoading = true;
    render();
    try {
      const res = await api("/api/assistant/chat", {
        method: "POST",
        body: JSON.stringify({ productId: state.productId, message: msg }),
      });
      state.assistantMessages.push({ role: "assistant", text: res.reply });
    } catch (err) {
      state.assistantMessages.push({
        role: "assistant",
        text: err.message || "Could not reach the assistant.",
        error: true,
      });
    }
    state.assistantLoading = false;
    render();
  }

  // ============================================================
  // IMPERSONATION
  // ============================================================
  async function startImpersonation() {
    try {
      const res = await api("/api/admin/impersonate/start", {
        method: "POST",
        body: JSON.stringify({ visitorId: state.visitorId }),
      });
      state.impersonating = Boolean(res.impersonating);
      state.impersonationVisitorId = res.visitorId;
      toast("Viewing as customer", "success");
      render();
    } catch (err) {
      toast(err.message || "Could not start preview.", "error");
    }
  }

  async function stopImpersonation() {
    try {
      await api("/api/admin/impersonate/stop", { method: "POST", body: "{}" });
    } catch {}
    state.impersonating = false;
    state.impersonationVisitorId = null;
    toast("Exited preview mode", "success");
    render();
  }

  // ============================================================
  // PROBLEM REPORTING (shown in Admin > Problems)
  // ============================================================
  function report(kind, message, extra = {}) {
    return api("/api/report", {
      method: "POST",
      body: JSON.stringify({ kind, message, page: location.pathname, ...extra }),
    });
  }

  let errorsSent = 0;
  const reportError = (message, detail) => {
    if (errorsSent++ < 3) report("browser", String(message), { detail: String(detail || "") }).catch(() => {});
  };
  window.addEventListener("error", (e) => reportError(e.message, `${e.filename}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => reportError(e.reason?.message || e.reason, e.reason?.stack));

  function openReport() {
    document.querySelector("#report-dialog")?.remove();
    const d = document.createElement("dialog");
    d.id = "report-dialog";
    d.className = "ppk-report";
    d.innerHTML = `<form id="report-form"><h2>Report a problem</h2>
      <label class="ppk-label">What went wrong?<textarea class="ppk-textarea" name="message" required maxlength="500"></textarea></label>
      <label class="ppk-label">Phone or email (optional)<input class="ppk-field" name="contact" maxlength="120"></label>
      <div><button class="ppk-btn ppk-btn-primary" type="submit">Send</button> <button class="ppk-btn" type="submit" formmethod="dialog" formnovalidate>Cancel</button></div></form>`;
    // Cancel closes the dialog without sending.
    d.querySelector("[formnovalidate]").addEventListener("click", (e) => { e.preventDefault(); d.remove(); });
    document.body.appendChild(d);
    d.showModal();
  }

  async function sendReport(form) {
    const data = Object.fromEntries(new FormData(form));
    try {
      await report("customer", data.message, { contact: data.contact });
      form.closest("dialog").remove();
      toast("Thank you. We've received your report.", "success");
    } catch (err) {
      form.closest("dialog").remove();
      toast(err.message || "Could not send your report.", "error");
    }
  }

  // ============================================================
  // BOOT
  // ============================================================
  loadInitial();
})();

// Show the back-to-top arrow only once the visitor has scrolled down.
addEventListener("scroll", () => document.body.classList.toggle("ppk-scrolled", scrollY > 500), { passive: true });
