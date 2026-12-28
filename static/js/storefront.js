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
    categories: [],
    videos: [],
    productId: null,
    products: [],
    filteredProducts: [],
    brands: [],
    search: "",
    category: "",
    activeBrand: "",
    gridTitle: "This Week's Best-sellers",
    cart: loadCart(),
    compare: loadCompare(),
    settings: { accentColor: "#2469c9", mpesaEnabled: false, offlinePaymentEnabled: true },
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
    cartDrawerOpen: false,
    aiCompareLoading: false,
    aiCompareOutput: "",
    aiCompareError: "",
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

  function addToCart(pid, qty = 1) {
    const p = state.products.find((x) => x.id === pid);
    if (!p) return;
    const e = state.cart.find((i) => i.productId === pid);
    if (e) e.quantity += qty;
    else state.cart.push({ productId: pid, quantity: qty });
    saveCart();
    render();
    toast("Added to cart", "success");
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
    state.route = location.pathname;
    handleRoute();
  });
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
      <a class="ppk-logo" href="/" data-nav="/">${site().logoUrl ? `<img src="${escapeHtml(safeImage(site().logoUrl))}" alt="${escapeHtml(site().storeName)}" />` : escapeHtml(site().storeName)}</a>
      <form class="ppk-search" id="search-form"><input type="search" id="search-input" placeholder="Search laptops, brands, specs…" value="${escapeHtml(state.search)}" /><button type="submit"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>Search</button></form>
      <div class="ppk-actions">
        <button class="ppk-action" id="open-cart-btn" aria-label="Open cart"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg><span>Cart</span>${count > 0 ? `<span class="ppk-badge">${count}</span>` : ""}</button>
        <a class="ppk-action" href="/admin" aria-label="Admin"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span>Account</span></a>
      </div>
    </div>${renderCompareTray()}</div></header>`;
  }

  function renderCompareTray() {
    const c = compareCount();
    if (c === 0) {
      return `<div class="ppk-compare-tray"><div class="container"><span>Compare (<strong>0</strong>) — select laptops to compare</span></div></div>`;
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
  function renderNav() {
    const activeBrand = (state.activeBrand || "").toLowerCase();
    return `<nav class="ppk-nav" aria-label="Brands"><div class="container">
      <a href="#" data-brand="" class="${!activeBrand ? "active" : ""}">All</a>
      ${state.brands
        .map((b) => {
          const isActive = b.slug.toLowerCase() === activeBrand;
          return `<a href="#" data-brand="${escapeHtml(b.slug)}" class="${
            isActive ? "active" : ""
          }">${escapeHtml(b.name)}</a>`;
        })
        .join("")}
    </div></nav>`;
  }

  // ============================================================
  // HERO CAROUSEL
  // ============================================================
  function renderHeroCarousel() {
    if (!slides().length) return "";
    state.heroIndex %= slides().length;
    return `<section class="ppk-hero-carousel" id="hero-carousel">
      <div class="ppk-hero-slides" id="hero-slides" style="transform:translateX(-${state.heroIndex * 100}%)">${slides().map(
        (s) =>
          `<div class="ppk-hero-slide"><img src="${escapeHtml(
            s.image
          )}" alt="${escapeHtml(
            s.title
          )}" /><div class="ppk-hero-overlay"><div class="ppk-hero-copy"><span class="ppk-hero-eyebrow">${escapeHtml(
            s.eyebrow
          )}</span><h1>${escapeHtml(
            s.title
          )}</h1><p>${escapeHtml(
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
          <div class="ppk-feature-icon">${escapeHtml(i.icon)}</div>
          <div><h3>${escapeHtml(i.title)}</h3><p>${escapeHtml(i.text)}</p></div>
        </div>`
      )
      .join("")}</section>`;
  }

  // ============================================================
  // FILTER BAR
  // ============================================================
  function renderFilterbar() {
    const cats = ["", ...state.categories];
    const active = (state.category || "").toLowerCase();
    const total = state.filteredProducts.length;
    return `<div class="ppk-filterbar">
      <div class="ppk-chips">${cats
        .map((c) => {
          const isActive = (c || "").toLowerCase() === active;
          return `<button class="ppk-chip ${
            isActive ? "active" : ""
          }" data-category="${escapeHtml(c)}">${escapeHtml(c || "All Laptops")}</button>`;
        })
        .join("")}</div>
      <div class="ppk-filter-meta">Showing <strong>${total}</strong> laptop${
      total === 1 ? "" : "s"
    }${state.search ? ` for “${escapeHtml(state.search)}”` : ""}${
      state.activeBrand ? ` in ${escapeHtml(state.activeBrand)}` : ""
    }</div>
    </div>`;
  }

  // ============================================================
  // PRODUCT GRID
  // ============================================================
  function renderProductCard(p) {
    const img = safeImage(p.images?.[0]);
    const sc = p.stock <= 0 ? "out" : p.stock <= 3 ? "low" : "in";
    const st =
      p.stock <= 0
        ? "Out of stock"
        : p.stock <= 3
        ? `Only ${p.stock} left`
        : "In stock";
    return `<a class="ppk-card" href="/product/${escapeHtml(
      p.id
    )}" data-nav="/product/${escapeHtml(p.id)}">
      <div class="ppk-card-media">
        <img src="${escapeHtml(img)}" alt="${escapeHtml(
      p.name
    )}" loading="lazy" />
        ${p.featured ? `<span class="ppk-card-tag featured">Featured</span>` : ""}
        ${p.stock <= 0 ? `<span class="ppk-card-tag">Sold Out</span>` : ""}
        <label class="ppk-card-compare" onclick="event.stopPropagation()"><input type="checkbox" data-compare-toggle="${escapeHtml(
          p.id
        )}" ${isComparing(p.id) ? "checked" : ""} />Compare</label>
      </div>
      <div class="ppk-card-body">
        <span class="ppk-card-brand">${escapeHtml(p.brand)}</span>
        <span class="ppk-card-title">${escapeHtml(p.name)}</span>
        <span class="ppk-card-price">${money(p.price)}</span>
        <span class="ppk-card-stock ${sc}">${st}</span>
      </div>
    </a>`;
  }

  function renderProductGrid(products, title = "This Week's Best-sellers") {
    return `<section class="ppk-section" id="products"><div class="ppk-section-head"><h2>${escapeHtml(
      title
    )}</h2><button class="ppk-section-link" data-category="">View all →</button></div>${
      products.length
        ? `<div class="ppk-grid">${products.map(renderProductCard).join("")}</div>`
        : `<div class="ppk-empty"><h3>No laptops found</h3><p>Try a different search or brand.</p></div>`
    }</section>`;
  }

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

  function renderWeonline() {
    return `<div class="ppk-weonline"><div class="ppk-weonline-bubble"><strong>We're Online! 🙋</strong>Do you need help buying?<a href="${escapeHtml(waLink())}" target="_blank" rel="noopener">Chat with us →</a></div></div>`;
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
          <div class="ppk-order-total"><span>Total</span><span>${money(
            total
          )}</span></div>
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
      <div><h4>Shop</h4><a href="#" data-brand="">All Laptops</a>${state.brands
        .slice(0, 4)
        .map((b) => `<a href="#" data-brand="${escapeHtml(b.slug)}">${escapeHtml(b.name)}</a>`)
        .join("")}</div>
      <div><h4>Support</h4><a href="${escapeHtml(telLink())}">Call Us</a><a href="mailto:${escapeHtml(site().email)}">Email Us</a><a href="/checkout" data-nav="/checkout">Checkout</a><a href="#" data-report>Report a problem</a><a href="/admin">Admin</a></div>
      <div><h4>Contact</h4><a href="${escapeHtml(telLink())}">📞 ${escapeHtml(site().phone)}</a><a href="mailto:${escapeHtml(site().email)}">✉️ ${escapeHtml(site().email)}</a><p style="margin-top:6px">${escapeHtml(site().location)}</p></div>
    </div><div class="ppk-footer-bottom">© ${new Date().getFullYear()} ${escapeHtml(site().storeName)}. All rights reserved.</div></div></footer>${renderContactFab()}${renderWeonline()}${renderCartDrawer()}`;
  }

  // Videos uploaded in the admin. With a product id, only that product's videos.
  function renderVideos(productId) {
    const list = state.videos.filter((v) => !productId || v.productId === productId);
    if (!list.length) return "";
    return `<section class="ppk-section"><div class="ppk-section-head"><h2>Videos</h2></div><div class="ppk-videos">${list
      .map((v) => `<figure><video src="${escapeHtml(v.url)}" controls preload="metadata" playsinline></video><figcaption><strong>${escapeHtml(v.title)}</strong><p>${escapeHtml(v.description)}</p></figcaption></figure>`)
      .join("")}</div></section>`;
  }

  function renderAbout() {
    if (!site().aboutText) return "";
    return `<section class="ppk-section ppk-panel"><h2>${escapeHtml(site().aboutTitle || "About us")}</h2><p class="ppk-about">${escapeHtml(site().aboutText)}</p></section>`;
  }

  function renderHome() {
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">${renderHeroCarousel()}${renderFeatures()}${renderFilterbar()}${renderProductGrid(
      state.filteredProducts,
      state.gridTitle
    )}${renderVideos()}${renderAbout()}</main>${renderFooter()}`;
  }

  // ============================================================
  // DETAIL PAGE
  // ============================================================
  function renderDetail() {
    const p = state.selectedProduct;
    if (!p) {
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container"><div class="ppk-empty"><h3>Laptop not found</h3><p>It may have been removed.</p></div></main>${renderFooter()}`;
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
                      }"><img src="${escapeHtml(img)}" alt="" /></button>`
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
          <div class="ppk-service-points">
            <span>🚚 Free delivery</span>
            <span>🛡️ Genuine warranty</span>
            <span>💬 Chat support</span>
            <span>💳 M-Pesa or offline</span>
          </div>
          ${renderAssistant()}
        </div>
      </div>
      ${renderVideos(p.id)}
      <section class="ppk-section">
        <div class="ppk-section-head"><h2>Similar laptops</h2></div>
        <div id="similar-grid" class="ppk-similar-grid"></div>
      </section>
    </main>${renderFooter()}`;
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
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container ppk-compare-page"><div class="ppk-empty"><h3>Nothing to compare yet</h3><p>Select laptops from the showroom to compare them side by side.</p><button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px">Browse laptops</button></div></main>${renderFooter()}`;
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
    </main>${renderFooter()}`;
  }

  // ============================================================
  // CHECKOUT
  // ============================================================
  function renderCheckout() {
    const items = state.cart
      .map((ci) => {
        const p = state.products.find((x) => x.id === ci.productId);
        return p ? { ...ci, product: p } : null;
      })
      .filter(Boolean);
    const total = items.reduce((s, i) => s + i.product.price * i.quantity, 0);
    if (!items.length && !state.orderResult) {
      return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container"><div class="ppk-empty" style="margin:40px 0"><h3>Your cart is empty</h3><p>Add a laptop to continue to checkout.</p><button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px">Browse laptops</button></div></main>${renderFooter()}`;
    }
    if (state.orderResult) return renderOrderSuccess();
    const mpesa = state.settings.mpesaEnabled;
    return `${renderTopbar()}${renderHeader()}${renderNav()}<main class="container">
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
              <div class="ppk-label ppk-label-full">
                Payment method
                <div class="ppk-payment-methods">
                  <label class="ppk-payment-option"><input type="radio" name="paymentMethod" value="mpesa" ${
                    mpesa ? "checked" : "disabled"
                  } /><span><strong>M-Pesa</strong><small>${
      mpesa ? "Pay now via STK push." : "Not configured by store."
    }</small></span></label>
                  <label class="ppk-payment-option"><input type="radio" name="paymentMethod" value="offline" ${
                    mpesa ? "" : "checked"
                  } /><span><strong>Offline payment</strong><small>Pay on delivery or via bank transfer.</small></span></label>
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
          <div class="ppk-order-total"><span>Total</span><span>${money(
            total
          )}</span></div>
        </section>
      </div>
    </main>${renderFooter()}`;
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
        <p class="ppk-panel-copy">Order reference <strong>${escapeHtml(o.reference)}</strong></p>
        <div class="ppk-notice ${
          paid ? "success" : pending ? "info" : ""
        }">${
      paid
        ? "Payment confirmed. Your receipt is ready to download."
        : pending
        ? "We're waiting for your M-Pesa payment. Approve the prompt on your phone, then tap Check payment status."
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
        <div style="margin-top:20px"><button class="ppk-btn" data-nav="/">Continue shopping</button></div>
      </section>
    </main>${renderFooter()}`;
  }
  // ============================================================
  // RENDER
  // ============================================================
  function render() {
    stopHeroTimer();
    if (state.route === "/checkout") {
      app.innerHTML = renderCheckout();
    } else if (state.route === "/compare") {
      app.innerHTML = renderComparePage();
    } else if (state.route.startsWith("/product/")) {
      app.innerHTML = renderDetail();
      loadSimilarProducts();
      scrollAssistantToBottom();
    } else {
      app.innerHTML = renderHome();
      startHeroTimer();
    }
    attachCommonListeners();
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
      applyAccentColor(settings.accentColor || "#2469c9");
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
    const s = (state.search || "").toLowerCase().trim();
    const c = (state.category || "").toLowerCase().trim();
    const b = (state.activeBrand || "").toLowerCase().trim();
    state.filteredProducts = state.products.filter((p) => {
      const h = [
        p.name,
        p.brand,
        p.category,
        p.description,
        ...Object.values(p.specs || {}),
      ]
        .join(" ")
        .toLowerCase();
      return (
        (!s || h.includes(s)) &&
        (!c || (p.category || "").toLowerCase() === c) &&
        (!b || (p.brand || "").toLowerCase() === b)
      );
    });
    state.gridTitle =
      s || c || b ? "Search results" : "This Week's Best-sellers";
  }

  function applyAccentColor(color) {
    if (/^#[0-9a-fA-F]{6}$/.test(color)) {
      document.documentElement.style.setProperty("--ppk-accent", color);
      document.documentElement.style.setProperty("--accent", color);
    }
  }

  async function trackVisit(path) {
    try {
      await api("/api/track", {
        method: "POST",
        body: JSON.stringify({ visitorId: state.visitorId, path, referrer: document.referrer }),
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
    const c = e.target.closest("[data-compare-toggle]");
    if (c) {
      e.stopPropagation();
      toggleCompare(c.dataset.compareToggle);
    }
  }

  function handleClick(e) {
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
      e.preventDefault();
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
    const brandBtn = e.target.closest("[data-brand]");
    if (brandBtn) {
      e.preventDefault();
      state.activeBrand = brandBtn.dataset.brand || "";
      applyFilters();
      render();
      return;
    }
    const cat = e.target.closest("[data-category]");
    if (cat) {
      e.preventDefault();
      state.category = cat.dataset.category || "";
      applyFilters();
      render();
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
      if (state.route === "/") {
        applyFilters();
        const g = document.querySelector("#products");
        if (g) {
          const html =
            renderFilterbar() +
            renderProductGrid(state.filteredProducts, state.gridTitle);
          g.outerHTML = html;
        }
      }
    }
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
          deliveryAddress: d.deliveryAddress,
          paymentMethod: d.paymentMethod,
          items: state.cart.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
          })),
        }),
      });
      state.orderResult = order;
      state.paymentStatus = order.paymentStatus;
      state.paymentMessage =
        order.paymentMethod === "mpesa"
          ? "Order placed. Tap 'Pay with M-Pesa' to receive the STK prompt."
          : "Order placed. We'll contact you for offline payment.";
      clearCart();
      state.checkoutSubmitting = false;
      render();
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
