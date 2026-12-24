/* ============================================================
   LaptopPlace Kenya — storefront SPA (full feature set)
   Includes:
   - Header with Compare tray (like Phone Place Kenya)
   - Product compare page + AI comparison
   - Slide-out cart drawer
   - "We're Online" chat bubble
   - Collapsible WhatsApp + TikTok widget
   - AI assistant on product page
   - Guest checkout, M-Pesa, offline payment
   - Admin (products, orders, analytics, settings)
   - Anonymous visit tracking
   ============================================================ */

(() => {
  "use strict";

  const app = document.querySelector("#app");
  const FALLBACK_IMAGE = "/images/laptop-silver.jpg";
  const CART_KEY = "synkline-cart";
  const VISITOR_KEY = "synkline-visitor";
  const LAST_ORDER_KEY = "synkline-last-order-reference";
  const COMPARE_KEY = "synkline-compare";
  const MAX_COMPARE = 4;

  const WHATSAPP_NUMBER = "254799095244";
  const TIKTOK_URL = "https://www.tiktok.com/@laptoplace";

  // ---------- Helpers ----------
  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));

  const money = (value) =>
    new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: "KES",
      maximumFractionDigits: 0,
    }).format(Number(value || 0));

  const safeImage = (value) => {
    const image = String(value || "");
    return image.startsWith("/images/") ||
      image.startsWith("/uploads/") ||
      image.startsWith("https://")
      ? image
      : FALLBACK_IMAGE;
  };

  const toast = (message, kind = "info") => {
    const existing = document.querySelector(".ppk-toast");
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = `ppk-toast ${kind}`;
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  };

  // ---------- State ----------
  const state = {
    route: "/",
    productId: null,
    products: [],
    filteredProducts: [],
    search: "",
    category: "",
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
    lastOrderReference: localStorage.getItem(LAST_ORDER_KEY) || "",
    adminSession: null,
    adminAuthed: false,
    adminTab: "products",
    adminProducts: [],
    adminOrders: [],
    adminAnalytics: null,
    adminSettings: null,
    adminLoginError: "",
    adminLoading: false,
    adminEditing: null,
    adminUploading: false,
    contactFabOpen: false,
    cartDrawerOpen: false,
    aiCompareLoading: false,
    aiCompareOutput: "",
    aiCompareError: "",
  };

  // ---------- Storage ----------
  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  }
  function loadCompare() {
    try {
      const raw = localStorage.getItem(COMPARE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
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
      id = (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(
        /-/g,
        ""
      );
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  }
  function setOrderReference(ref) {
    state.lastOrderReference = ref || "";
    if (ref) localStorage.setItem(LAST_ORDER_KEY, ref);
    else localStorage.removeItem(LAST_ORDER_KEY);
  }

  // ---------- Cart ops ----------
  function cartCount() {
    return state.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  }
  function addToCart(productId, quantity = 1) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;
    const existing = state.cart.find((i) => i.productId === productId);
    if (existing) existing.quantity += quantity;
    else state.cart.push({ productId, quantity });
    saveCart();
    render();
    toast("Added to cart", "success");
  }
  function updateCartQty(productId, quantity) {
    const q = Math.max(0, Number(quantity) || 0);
    const item = state.cart.find((i) => i.productId === productId);
    if (!item) return;
    if (q === 0) state.cart = state.cart.filter((i) => i.productId !== productId);
    else item.quantity = q;
    saveCart();
    render();
  }
  function removeFromCart(productId) {
    state.cart = state.cart.filter((i) => i.productId !== productId);
    saveCart();
    render();
  }
  function clearCart() {
    state.cart = [];
    saveCart();
  }

  // ---------- Compare ops ----------
  function compareCount() {
    return state.compare.length;
  }
  function isComparing(productId) {
    return state.compare.includes(productId);
  }
  function toggleCompare(productId) {
    if (isComparing(productId)) {
      state.compare = state.compare.filter((id) => id !== productId);
    } else {
      if (state.compare.length >= MAX_COMPARE) {
        toast(`You can compare up to ${MAX_COMPARE} laptops.`, "error");
        return;
      }
      state.compare.push(productId);
    }
    saveCompare();
    render();
  }
  function clearCompare() {
    state.compare = [];
    saveCompare();
    render();
  }

  // ---------- API ----------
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
    } catch {
      /* ignore */
    }
    if (!res.ok) {
      const message = (body && (body.error || body.message)) || `Request failed (${res.status})`;
      const err = new Error(message);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return body;
  }

  // ---------- Navigation ----------
  function navigate(path) {
    history.pushState({}, "", path);
    state.route = path;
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
    } else if (path === "/admin") {
      initAdmin();
    } else {
      state.productId = null;
      render();
    }
  }

  // ---------- Render: Header ----------
  function renderTopbar() {
    return `
      <div class="ppk-topbar">
        <div class="container">
          <span>🚚 Free Countrywide Delivery on Any Laptop You Purchase</span>
          <div class="ppk-contact">
            <a href="tel:+${WHATSAPP_NUMBER}">📞 +254 799 095 244</a>
            <a href="mailto:info@laptopplacekenya.co.ke">✉️ info@laptopplacekenya.co.ke</a>
          </div>
        </div>
      </div>
    `;
  }

  function renderHeader() {
    const count = cartCount();
    return `
      <header class="ppk-header">
        <div class="container">
          <div class="ppk-header-row">
            <a class="ppk-logo" href="/" data-nav="/">
              Laptop<span>Place</span> Kenya
            </a>
            <form class="ppk-search" id="search-form">
              <input
                type="search"
                id="search-input"
                placeholder="Search laptops, brands, specs…"
                value="${escapeHtml(state.search)}"
                aria-label="Search products"
              />
              <button type="submit">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5">
                  <circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>
                </svg>
                Search
              </button>
            </form>
            <div class="ppk-actions">
              <button class="ppk-action" id="open-cart-btn" aria-label="Cart">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/>
                  <line x1="3" y1="6" x2="21" y2="6"/>
                  <path d="M16 10a4 4 0 01-8 0"/>
                </svg>
                <span>Cart</span>
                ${count > 0 ? `<span class="ppk-badge">${count}</span>` : ""}
              </button>
              <a class="ppk-action" href="/admin" data-nav="/admin" aria-label="Admin">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
                  <circle cx="12" cy="7" r="4"/>
                </svg>
                <span>Account</span>
              </a>
            </div>
          </div>
          ${renderCompareTray()}
        </div>
      </header>
    `;
  }

  function renderCompareTray() {
    const count = compareCount();
    if (count === 0) {
      return `
        <div class="ppk-compare-tray">
          <div class="container">
            <span>Compare (<strong>0</strong>) — select laptops to compare side by side</span>
          </div>
        </div>
      `;
    }
    const items = state.compare
      .map((id) => state.products.find((p) => p.id === id))
      .filter(Boolean);
    return `
      <div class="ppk-compare-tray">
        <div class="container">
          <span>Compare (<strong>${count}</strong>)</span>
          <div class="ppk-compare-items">
            ${items
              .map(
                (p) => `
              <span class="ppk-compare-chip">
                ${escapeHtml(p.name)}
                <button type="button" data-compare-remove="${escapeHtml(p.id)}" aria-label="Remove from compare">×</button>
              </span>`
              )
              .join("")}
          </div>
          <div class="ppk-compare-actions">
            <button class="ppk-btn ppk-btn-sm" data-compare-clear>Clear</button>
            <button class="ppk-btn ppk-btn-sm ppk-btn-primary" data-nav="/compare">Compare now</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderNav() {
    const cats = ["All", "Everyday", "Creator", "2-in-1", "Performance"];
    const active = (state.category || "").toLowerCase();
    return `
      <nav class="ppk-nav" aria-label="Categories">
        <div class="container">
          ${cats
            .map((c) => {
              const value = c === "All" ? "" : c;
              const isActive = (value || "").toLowerCase() === active;
              return `<a href="#" data-category="${escapeHtml(value)}" class="${
                isActive ? "active" : ""
              }">${escapeHtml(c)}</a>`;
            })
            .join("")}
        </div>
      </nav>
    `;
  }

  function renderHero() {
    return `
      <section class="ppk-hero">
        <div class="ppk-hero-content">
          <span class="ppk-hero-eyebrow">New Arrivals</span>
          <h1>Shop Smart. Work Better.</h1>
          <p>
            Carefully selected laptops with real specifications, honest pricing,
            and countrywide delivery. Order as a guest — no account needed.
          </p>
          <button class="ppk-hero-cta" data-scroll="products">
            Browse Laptops
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M5 12h14M13 6l6 6-6 6"/>
            </svg>
          </button>
        </div>
      </section>
    `;
  }

  function renderFeatures() {
    const items = [
      { icon: "🚚", title: "Free Countrywide Delivery", text: "On every laptop you purchase." },
      { icon: "🛡️", title: "Genuine Products", text: "Real specs, real stock, real warranty." },
      { icon: "💬", title: "Expert Support", text: "Chat with us before you buy." },
      { icon: "💳", title: "Flexible Payment", text: "M-Pesa or pay on delivery." },
    ];
    return `
      <section class="ppk-features">
        ${items
          .map(
            (i) => `
          <div class="ppk-feature">
            <div class="ppk-feature-icon">${i.icon}</div>
            <div>
              <h3>${i.title}</h3>
              <p>${i.text}</p>
            </div>
          </div>`
          )
          .join("")}
      </section>
    `;
  }

  function renderFilterbar() {
    const cats = ["", "Everyday", "Creator", "2-in-1", "Performance"];
    const active = (state.category || "").toLowerCase();
    const labels = {
      "": "All Laptops",
      Everyday: "Everyday",
      Creator: "Creator",
      "2-in-1": "2-in-1",
      Performance: "Performance",
    };
    const total = state.filteredProducts.length;
    return `
      <div class="ppk-filterbar">
        <div class="ppk-chips">
          ${cats
            .map((c) => {
              const isActive = (c || "").toLowerCase() === active;
              return `<button class="ppk-chip ${
                isActive ? "active" : ""
              }" data-category="${escapeHtml(c)}">${escapeHtml(labels[c])}</button>`;
            })
            .join("")}
        </div>
        <div class="ppk-filter-meta">
          Showing <strong>${total}</strong> laptop${total === 1 ? "" : "s"}${
            state.search ? ` for “${escapeHtml(state.search)}”` : ""
          }
        </div>
      </div>
    `;
  }

  function renderProductCard(product) {
    const image = safeImage(product.images?.[0]);
    const stockClass = product.stock <= 0 ? "out" : product.stock <= 3 ? "low" : "in";
    const stockText =
      product.stock <= 0
        ? "Out of stock"
        : product.stock <= 3
        ? `Only ${product.stock} left`
        : "In stock";
    const comparing = isComparing(product.id);
    return `
      <a class="ppk-card" href="/product/${escapeHtml(product.id)}" data-nav="/product/${escapeHtml(
      product.id
    )}">
        <div class="ppk-card-media">
          <img src="${escapeHtml(image)}" alt="${escapeHtml(product.name)}" loading="lazy" />
          ${product.featured ? `<span class="ppk-card-tag featured">Featured</span>` : ""}
          ${product.stock <= 0 ? `<span class="ppk-card-tag">Sold Out</span>` : ""}
          <label class="ppk-card-compare" onclick="event.stopPropagation()">
            <input type="checkbox" data-compare-toggle="${escapeHtml(product.id)}" ${
      comparing ? "checked" : ""
    } />
            Compare
          </label>
        </div>
        <div class="ppk-card-body">
          <span class="ppk-card-brand">${escapeHtml(product.brand)}</span>
          <span class="ppk-card-title">${escapeHtml(product.name)}</span>
          <span class="ppk-card-price">${money(product.price)}</span>
          <span class="ppk-card-stock ${stockClass}">${stockText}</span>
        </div>
      </a>
    `;
  }

  function renderProductGrid(products, title = "This Week's Best-sellers", linkText = "View all") {
    return `
      <section class="ppk-section" id="products">
        <div class="ppk-section-head">
          <h2>${escapeHtml(title)}</h2>
          <button class="ppk-section-link" data-category="">${escapeHtml(
            linkText
          )} →</button>
        </div>
        ${
          products.length
            ? `<div class="ppk-grid">${products.map(renderProductCard).join("")}</div>`
            : `<div class="ppk-empty"><h3>No laptops found</h3><p>Try a different search or category.</p></div>`
        }
      </section>
    `;
  }

  function renderWeonline() {
    return `
      <div class="ppk-weonline">
        <div class="ppk-weonline-bubble">
          <strong>We're Online! 🙋</strong>
          Do you need help buying?
          <a href="https://wa.me/${WHATSAPP_NUMBER}" target="_blank" rel="noopener">Chat with us →</a>
        </div>
      </div>
    `;
  }

  function renderContactFab() {
    const open = state.contactFabOpen;
    return `
      <div class="ppk-contact-fab ${open ? "open" : ""}" id="contact-fab">
        <div class="ppk-contact-fab-menu" id="contact-fab-menu">
          <a class="ppk-contact-fab-link ppk-wa" href="https://wa.me/${WHATSAPP_NUMBER}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">
            <span class="ppk-fab-icon">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
              </svg>
            </span>
            Chat on WhatsApp
          </a>
          <a class="ppk-contact-fab-link ppk-tt" href="${TIKTOK_URL}" target="_blank" rel="noopener" aria-label="Follow on TikTok">
            <span class="ppk-fab-icon">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-5.2 1.74 2.89 2.89 0 012.31-4.64 2.93 2.93 0 01.88.13V9.4a6.84 6.84 0 00-1-.05A6.33 6.33 0 005 20.1a6.34 6.34 0 0010.86-4.43v-7a8.16 8.16 0 004.77 1.52v-3.4a4.85 4.85 0 01-1-.1z"/>
              </svg>
            </span>
            Follow on TikTok
          </a>
        </div>
        <button class="ppk-contact-fab-toggle" id="contact-fab-toggle" type="button" aria-label="${
          open ? "Close contact options" : "Open contact options"
        }" aria-expanded="${open}" aria-controls="contact-fab-menu">
          <svg class="ppk-icon-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
          </svg>
          <svg class="ppk-icon-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
    `;
  }

  function renderCartDrawer() {
    const open = state.cartDrawerOpen;
    const items = state.cart
      .map((ci) => {
        const p = state.products.find((x) => x.id === ci.productId);
        return p ? { ...ci, product: p } : null;
      })
      .filter(Boolean);
    const total = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);
    return `
      <div class="ppk-drawer-backdrop ${open ? "open" : ""}" id="cart-backdrop"></div>
      <aside class="ppk-drawer ${open ? "open" : ""}" id="cart-drawer" aria-hidden="${!open}">
        <div class="ppk-drawer-head">
          <h2>Your cart (${cartCount()})</h2>
          <button class="ppk-drawer-close" id="close-cart-btn" aria-label="Close cart">×</button>
        </div>
        <div class="ppk-drawer-body">
          ${
            items.length
              ? items
                  .map(
                    (i) => `
              <div class="ppk-order-line">
                <img src="${escapeHtml(safeImage(i.product.images?.[0]))}" alt="" />
                <div>
                  <h3>${escapeHtml(i.product.name)}</h3>
                  <div class="ppk-order-meta">${escapeHtml(i.product.brand)} · Qty ${i.quantity}</div>
                  <div class="ppk-order-meta">
                    <button class="ppk-btn ppk-btn-sm" data-cart-dec="${escapeHtml(i.productId)}">−</button>
                    <button class="ppk-btn ppk-btn-sm" data-cart-inc="${escapeHtml(i.productId)}">+</button>
                    <button class="ppk-btn ppk-btn-sm ppk-btn-danger" data-cart-remove="${escapeHtml(
                      i.productId
                    )}">Remove</button>
                  </div>
                </div>
                <div class="ppk-order-price">${money(i.product.price * i.quantity)}</div>
              </div>
            `
                  )
                  .join("")
              : `<div class="ppk-drawer-empty">Your cart is empty.</div>`
          }
        </div>
        <div class="ppk-drawer-foot">
          <div class="ppk-order-total">
            <span>Total</span>
            <span>${money(total)}</span>
          </div>
          <button class="ppk-btn ppk-btn-primary ppk-btn-block" id="drawer-checkout-btn" ${
            items.length ? "" : "disabled"
          }>Checkout</button>
        </div>
      </aside>
    `;
  }

  function renderFooter() {
    return `
      <footer class="ppk-footer">
        <div class="container">
          <div class="ppk-footer-grid">
            <div>
              <h4>LaptopPlace Kenya</h4>
              <p>Your trusted source for genuine laptops and accessories in Kenya.</p>
            </div>
            <div>
              <h4>Shop</h4>
              <a href="#" data-category="">All Laptops</a>
              <a href="#" data-category="Everyday">Everyday</a>
              <a href="#" data-category="Creator">Creator</a>
              <a href="#" data-category="2-in-1">2-in-1</a>
            </div>
            <div>
              <h4>Support</h4>
              <a href="tel:+${WHATSAPP_NUMBER}">Call Us</a>
              <a href="mailto:info@laptopplacekenya.co.ke">Email Us</a>
              <a href="/checkout" data-nav="/checkout">Checkout</a>
              <a href="/admin" data-nav="/admin">Admin</a>
            </div>
            <div>
              <h4>Contact</h4>
              <a href="tel:+${WHATSAPP_NUMBER}">📞 +254 799 095 244</a>
              <a href="mailto:info@laptopplacekenya.co.ke">✉️ info@laptopplacekenya.co.ke</a>
              <p style="margin-top:6px;">Nairobi, Kenya</p>
            </div>
          </div>
          <div class="ppk-footer-bottom">
            © ${new Date().getFullYear()} LaptopPlace Kenya. All rights reserved.
          </div>
        </div>
      </footer>
      ${renderContactFab()}
      ${renderWeonline()}
      ${renderCartDrawer()}
    `;
  }

  function renderHome() {
    return `
      ${renderTopbar()}
      ${renderHeader()}
      ${renderNav()}
      <main class="container">
        ${renderHero()}
        ${renderFeatures()}
        ${renderFilterbar()}
        ${renderProductGrid(state.filteredProducts, state.gridTitle)}
      </main>
      ${renderFooter()}
    `;
  }

  // ---------- Render: Product detail ----------
  function renderDetail() {
    const p = state.selectedProduct;
    if (!p) {
      return `
        ${renderTopbar()}${renderHeader()}${renderNav()}
        <main class="container">
          <div class="ppk-empty">
            <h3>Laptop not found</h3>
            <p>It may have been removed.</p>
          </div>
        </main>
        ${renderFooter()}
      `;
    }
    const images = (p.images && p.images.length ? p.images : [FALLBACK_IMAGE]).map(safeImage);
    const activeImage = images[state.galleryIndex] || images[0];
    const stockClass = p.stock <= 0 ? "sold" : p.stock <= 3 ? "low" : "";
    const stockText =
      p.stock <= 0 ? "Out of stock" : p.stock <= 3 ? `Only ${p.stock} left` : "In stock";

    return `
      ${renderTopbar()}${renderHeader()}${renderNav()}
      <main class="container">
        <div class="ppk-detail-layout">
          <div>
            <button class="ppk-back-link" data-nav="/">
              ← Back to showroom
            </button>
            <div class="ppk-gallery-main">
              <img src="${escapeHtml(activeImage)}" alt="${escapeHtml(p.name)}" />
              ${
                images.length > 1
                  ? `
                <button class="ppk-gallery-arrow ppk-gallery-prev" id="gallery-prev" aria-label="Previous image">‹</button>
                <button class="ppk-gallery-arrow ppk-gallery-next" id="gallery-next" aria-label="Next image">›</button>
                <span class="ppk-gallery-count">${state.galleryIndex + 1} / ${images.length}</span>
              `
                  : ""
              }
            </div>
            ${
              images.length > 1
                ? `<div class="ppk-thumbs">${images
                    .map(
                      (img, i) => `
                  <button class="ppk-thumb ${i === state.galleryIndex ? "active" : ""}" data-gallery-index="${i}">
                    <img src="${escapeHtml(img)}" alt="View ${i + 1}" />
                  </button>`
                    )
                    .join("")}</div>`
                : ""
            }
            <div class="ppk-spec-section">
              <div class="ppk-section-head"><h2>Specifications</h2></div>
              <div class="ppk-spec-grid">
                ${Object.entries(p.specs || {})
                  .map(
                    ([k, v]) => `
                  <div class="ppk-spec-tile">
                    <span>${escapeHtml(k)}</span>
                    <span>${escapeHtml(v)}</span>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>
          </div>

          <div class="ppk-detail-copy">
            <div class="ppk-detail-brand">${escapeHtml(p.brand)} · ${escapeHtml(p.category)}</div>
            <h1 class="ppk-detail-title">${escapeHtml(p.name)}</h1>
            <div class="ppk-stock-line">
              <span class="ppk-stock-dot ${stockClass}"></span> ${stockText}
            </div>
            <div class="ppk-detail-price">${money(p.price)}</div>
            <p class="ppk-detail-description">${escapeHtml(p.description)}</p>
            <div class="ppk-detail-actions">
              <div class="ppk-qty">
                <button type="button" id="qty-dec" aria-label="Decrease quantity">−</button>
                <input id="qty-input" type="number" min="1" max="${Math.max(
                  1,
                  p.stock
                )}" value="1" />
                <button type="button" id="qty-inc" aria-label="Increase quantity">+</button>
              </div>
              <button class="ppk-btn ppk-btn-primary" id="add-to-cart-btn" ${
                p.stock <= 0 ? "disabled" : ""
              }>
                ${p.stock <= 0 ? "Out of stock" : "Add to cart"}
              </button>
              <button class="ppk-btn ppk-btn-dark" id="buy-now-btn" ${
                p.stock <= 0 ? "disabled" : ""
              }>
                Buy now
              </button>
              <label class="ppk-card-compare" style="position:static;">
                <input type="checkbox" data-compare-toggle="${escapeHtml(p.id)}" ${
      isComparing(p.id) ? "checked" : ""
    } />
                Add to compare
              </label>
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

        <section class="ppk-section">
          <div class="ppk-section-head">
            <h2>Similar laptops</h2>
          </div>
          <div id="similar-grid" class="ppk-similar-grid"></div>
        </section>
      </main>
      ${renderFooter()}
    `;
  }

  function renderAssistant() {
    const messages = state.assistantMessages;
    return `
      <div class="ppk-assistant">
        <div class="ppk-assistant-head">
          <div class="ppk-assistant-avatar">AI</div>
          <div>
            <h3>Ask about this laptop</h3>
            <p>Answers based only on the product details above.</p>
          </div>
        </div>
        <div class="ppk-assistant-messages" id="assistant-messages">
          ${
            messages.length
              ? messages
                  .map(
                    (m) => `
              <div class="ppk-assistant-message ${m.role === "user" ? "user" : ""} ${
                      m.error ? "error" : ""
                    }">${escapeHtml(m.text)}</div>
            `
                  )
                  .join("")
              : `<div class="ppk-assistant-message">Hi! Ask me anything about this laptop's specs, battery, or suitability.</div>`
          }
        </div>
        <form class="ppk-assistant-form" id="assistant-form">
          <textarea id="assistant-input" placeholder="e.g. Is this good for video editing?" ${
            state.assistantLoading ? "disabled" : ""
          }></textarea>
          <button class="ppk-btn ppk-btn-primary" type="submit" ${
            state.assistantLoading ? "disabled" : ""
          }>${state.assistantLoading ? "…" : "Ask"}</button>
        </form>
      </div>
    `;
  }

  // ---------- Render: Compare page ----------
  function renderComparePage() {
    const items = state.compare
      .map((id) => state.products.find((p) => p.id === id))
      .filter(Boolean);
    if (!items.length) {
      return `
        ${renderTopbar()}${renderHeader()}${renderNav()}
        <main class="container ppk-compare-page">
          <div class="ppk-empty">
            <h3>Nothing to compare yet</h3>
            <p>Select laptops from the showroom to compare them side by side.</p>
            <button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px;">Browse laptops</button>
          </div>
        </main>
        ${renderFooter()}
      `;
    }

    const specKeys = Array.from(
      new Set(items.flatMap((p) => Object.keys(p.specs || {})))
    );

    return `
      ${renderTopbar()}${renderHeader()}${renderNav()}
      <main class="container ppk-compare-page">
        <div class="ppk-section-head">
          <h2>Compare laptops</h2>
          <button class="ppk-btn ppk-btn-sm" data-compare-clear>Clear all</button>
        </div>

        <div class="ppk-compare-grid">
          ${items
            .map(
              (p) => `
            <div class="ppk-compare-card">
              <img src="${escapeHtml(safeImage(p.images?.[0]))}" alt="${escapeHtml(p.name)}" />
              <h3>${escapeHtml(p.name)}</h3>
              <div class="ppk-compare-price">${money(p.price)}</div>
              <div class="ppk-order-meta">${escapeHtml(p.brand)} · ${escapeHtml(p.category)}</div>
              <button class="ppk-compare-remove" data-compare-remove="${escapeHtml(p.id)}">Remove</button>
            </div>`
            )
            .join("")}
        </div>

        <div class="ppk-compare-table-wrap">
          <table class="ppk-compare-table">
            <thead>
              <tr>
                <th>Spec</th>
                ${items.map((p) => `<th>${escapeHtml(p.name)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Price</th>
                ${items.map((p) => `<td><strong>${money(p.price)}</strong></td>`).join("")}
              </tr>
              <tr>
                <th>Stock</th>
                ${items.map((p) => `<td>${p.stock > 0 ? `${p.stock} in stock` : "Out of stock"}</td>`).join("")}
              </tr>
              <tr>
                <th>Category</th>
                ${items.map((p) => `<td>${escapeHtml(p.category)}</td>`).join("")}
              </tr>
              ${specKeys
                .map(
                  (key) => `
                <tr>
                  <th>${escapeHtml(key)}</th>
                  ${items
                    .map((p) => `<td>${escapeHtml(p.specs?.[key] ?? "—")}</td>`)
                    .join("")}
                </tr>`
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
          }>
            ${state.aiCompareLoading ? "Analysing…" : "Ask AI to compare"}
          </button>
          ${
            state.aiCompareOutput
              ? `<div class="ppk-ai-compare-output">${escapeHtml(state.aiCompareOutput)}</div>`
              : ""
          }
          ${
            state.aiCompareError
              ? `<div class="ppk-ai-compare-output error">${escapeHtml(state.aiCompareError)}</div>`
              : ""
          }
        </div>
      </main>
      ${renderFooter()}
    `;
  }

  // ---------- Render: Checkout ----------
  function renderCheckout() {
    const items = state.cart
      .map((ci) => {
        const p = state.products.find((x) => x.id === ci.productId);
        return p ? { ...ci, product: p } : null;
      })
      .filter(Boolean);
    const total = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);

    if (!items.length && !state.orderResult) {
      return `
        ${renderTopbar()}${renderHeader()}${renderNav()}
        <main class="container">
          <div class="ppk-empty" style="margin:40px 0;">
            <h3>Your cart is empty</h3>
            <p>Add a laptop to continue to checkout.</p>
            <button class="ppk-btn ppk-btn-primary" data-nav="/" style="margin-top:14px;">Browse laptops</button>
          </div>
        </main>
        ${renderFooter()}
      `;
    }

    if (state.orderResult) {
      return renderOrderSuccess();
    }

    const mpesaEnabled = state.settings.mpesaEnabled;
    return `
      ${renderTopbar()}${renderHeader()}${renderNav()}
      <main class="container">
        <div class="ppk-checkout-layout">
          <section class="ppk-panel">
            <h2>Guest checkout</h2>
            <p class="ppk-panel-copy">No account needed. We'll send your receipt to your email.</p>
            <form id="checkout-form" novalidate>
              <div class="ppk-form-grid">
                <label class="ppk-label">Full name
                  <input class="ppk-field" name="name" required autocomplete="name" />
                </label>
                <label class="ppk-label">Email
                  <input class="ppk-field" name="email" type="email" required autocomplete="email" />
                </label>
                <label class="ppk-label">Phone (M-Pesa)
                  <input class="ppk-field" name="phone" required autocomplete="tel" placeholder="07xx xxx xxx" />
                </label>
                <label class="ppk-label">Delivery address
                  <input class="ppk-field" name="deliveryAddress" required autocomplete="street-address" />
                </label>
                <div class="ppk-label ppk-label-full">
                  Payment method
                  <div class="ppk-payment-methods">
                    <label class="ppk-payment-option">
                      <input type="radio" name="paymentMethod" value="mpesa" ${
                        mpesaEnabled ? "checked" : "disabled"
                      } />
                      <span>
                        <strong>M-Pesa</strong>
                        <small>${
                          mpesaEnabled
                            ? "Pay now via STK push to your phone."
                            : "Not configured by the store."
                        }</small>
                      </span>
                    </label>
                    <label class="ppk-payment-option">
                      <input type="radio" name="paymentMethod" value="offline" ${
                        mpesaEnabled ? "" : "checked"
                      } />
                      <span>
                        <strong>Offline payment</strong>
                        <small>Pay on delivery or via bank transfer.</small>
                      </span>
                    </label>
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
              <div style="margin-top:16px; display:flex; gap:10px; flex-wrap:wrap;">
                <button class="ppk-btn ppk-btn-primary" type="submit" ${
                  state.checkoutSubmitting ? "disabled" : ""
                }>${state.checkoutSubmitting ? "Placing order…" : "Place order"}</button>
                <button class="ppk-btn" type="button" data-nav="/">Keep shopping</button>
              </div>
            </form>
          </section>

          <section class="ppk-panel">
            <h2>Order summary</h2>
            <p class="ppk-panel-copy">${items.length} item${items.length === 1 ? "" : "s"}</p>
            ${items
              .map(
                (i) => `
              <div class="ppk-order-line">
                <img src="${escapeHtml(safeImage(i.product.images?.[0]))}" alt="" />
                <div>
                  <h3>${escapeHtml(i.product.name)}</h3>
                  <div class="ppk-order-meta">${escapeHtml(i.product.brand)} · Qty ${i.quantity}</div>
                  <div class="ppk-order-meta">
                    <button class="ppk-btn ppk-btn-sm" data-cart-dec="${escapeHtml(i.productId)}">−</button>
                    <button class="ppk-btn ppk-btn-sm" data-cart-inc="${escapeHtml(i.productId)}">+</button>
                    <button class="ppk-btn ppk-btn-sm ppk-btn-danger" data-cart-remove="${escapeHtml(
                      i.productId
                    )}">Remove</button>
                  </div>
                </div>
                <div class="ppk-order-price">${money(i.product.price * i.quantity)}</div>
              </div>
            `
              )
              .join("")}
            <div class="ppk-order-total">
              <span>Total</span>
              <span>${money(total)}</span>
            </div>
          </section>
        </div>
      </main>
      ${renderFooter()}
    `;
  }

  function renderOrderSuccess() {
    const o = state.orderResult;
    const paid = o.paymentStatus === "paid";
    const pending = o.paymentStatus === "pending" || o.paymentStatus === "starting";
    return `
      ${renderTopbar()}${renderHeader()}${renderNav()}
      <main class="container">
        <section class="ppk-panel" style="margin:36px 0; max-width:640px; margin-inline:auto; text-align:center;">
          <h2 style="margin-bottom:8px;">Thank you, ${escapeHtml(o.name)}!</h2>
          <p class="ppk-panel-copy">Order reference <strong>${escapeHtml(o.reference)}</strong></p>
          <div class="ppk-notice ${paid ? "success" : pending ? "info" : ""}">
            ${
              paid
                ? "Payment confirmed. We'll deliver your laptop shortly."
                : pending
                ? "We're waiting for your M-Pesa payment. Approve the prompt on your phone."
                : "Your order is received. Please complete payment to confirm delivery."
            }
          </div>
          ${
            o.paymentMethod === "mpesa" && !paid
              ? `<button class="ppk-btn ppk-btn-primary" id="pay-now-btn" style="margin-top:14px;">
                  ${
                    state.paymentStatus === "starting"
                      ? "Sending prompt…"
                      : "Pay with M-Pesa"
                  }
                </button>
                <button class="ppk-btn" id="check-payment-btn" style="margin-top:14px;">
                  Check payment status
                </button>`
              : ""
          }
          <div style="margin-top:20px;">
            <button class="ppk-btn" data-nav="/">Continue shopping</button>
          </div>
        </section>
      </main>
      ${renderFooter()}
    `;
  }

  // ---------- Render: Admin ----------
  function renderAdmin() {
    if (!state.adminSession) {
      return `
        ${renderTopbar()}${renderHeader()}${renderNav()}
        <main class="container">
          <div class="ppk-admin-login-wrap">
            <div class="ppk-panel">
              <h2>Admin sign in</h2>
              <p class="ppk-panel-copy">Enter your administrator credentials.</p>
              <form id="admin-login-form">
                <label class="ppk-label">Username
                  <input class="ppk-field" name="username" value="admin" autocomplete="username" />
                </label>
                <label class="ppk-label" style="margin-top:10px;">Password
                  <input class="ppk-field" name="password" type="password" autocomplete="current-password" />
                </label>
                ${
                  state.adminLoginError
                    ? `<div class="ppk-notice error">${escapeHtml(state.adminLoginError)}</div>`
                    : ""
                }
                <button class="ppk-btn ppk-btn-primary ppk-btn-block" type="submit" style="margin-top:14px;">
                  Sign in
                </button>
              </form>
              ${
                state.adminSession && state.adminSession.configured === false
                  ? `<div class="ppk-notice warning" style="margin-top:14px;">
                      Admin access isn't configured yet. Add a strong <code>ADMIN_PASSWORD</code> through project secrets.
                    </div>`
                  : ""
              }
            </div>
          </div>
        </main>
        ${renderFooter()}
      `;
    }

    return `
      ${renderTopbar()}${renderHeader()}${renderNav()}
      <main class="container ppk-admin-page">
        <div class="ppk-admin-heading">
          <h1>Store admin</h1>
          <button class="ppk-btn" id="admin-logout-btn">Sign out</button>
        </div>
        <div class="ppk-admin-layout">
          <nav class="ppk-admin-nav">
            ${["products", "orders", "analytics", "settings"]
              .map(
                (t) => `
              <button class="ppk-admin-tab ${
                state.adminTab === t ? "active" : ""
              }" data-admin-tab="${t}">
                ${
                  { products: "📦 Products", orders: "🧾 Orders", analytics: "📊 Analytics", settings: "⚙️ Settings" }[t]
                }
              </button>`
              )
              .join("")}
          </nav>
          <section class="ppk-admin-content">
            ${
              state.adminTab === "products"
                ? renderAdminProducts()
                : state.adminTab === "orders"
                ? renderAdminOrders()
                : state.adminTab === "analytics"
                ? renderAdminAnalytics()
                : renderAdminSettings()
            }
          </section>
        </div>
      </main>
      ${renderFooter()}
    `;
  }

  function renderAdminProducts() {
    return `
      <div class="ppk-panel">
        <div class="ppk-section-head">
          <h2>Products</h2>
          <button class="ppk-btn ppk-btn-primary ppk-btn-sm" id="admin-new-product-btn">+ New product</button>
        </div>
        <div class="ppk-admin-table-wrap">
          <table class="ppk-admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Featured</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${
                state.adminProducts.length
                  ? state.adminProducts
                      .map(
                        (p) => `
                  <tr>
                    <td>
                      <div class="ppk-admin-product">
                        <img src="${escapeHtml(safeImage(p.images?.[0]))}" alt="" />
                        <span>${escapeHtml(p.name)}</span>
                      </div>
                    </td>
                    <td>${escapeHtml(p.category)}</td>
                    <td>${money(p.price)}</td>
                    <td>${p.stock}</td>
                    <td>${p.featured ? "Yes" : "No"}</td>
                    <td>
                      <button class="ppk-btn ppk-btn-sm" data-admin-edit-product="${escapeHtml(p.id)}">Edit</button>
                      <button class="ppk-btn ppk-btn-sm ppk-btn-danger" data-admin-delete-product="${escapeHtml(
                        p.id
                      )}">Delete</button>
                    </td>
                  </tr>
                `
                      )
                      .join("")
                  : `<tr><td colspan="6"><div class="ppk-empty">No products yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
        ${renderAdminProductEditor()}
      </div>
    `;
  }

  function renderAdminProductEditor() {
    if (!state.adminEditing) return "";
    const p = state.adminEditing;
    return `
      <div class="ppk-panel" id="product-editor-panel" style="margin-top:16px;">
        <h2>${p.id ? "Edit product" : "New product"}</h2>
        <form id="product-editor-form">
          <div class="ppk-editor-grid">
            <label class="ppk-label">Name
              <input class="ppk-field" name="name" value="${escapeHtml(p.name || "")}" required />
            </label>
            <label class="ppk-label">Brand
              <input class="ppk-field" name="brand" value="${escapeHtml(p.brand || "")}" required />
            </label>
            <label class="ppk-label">Category
              <input class="ppk-field" name="category" value="${escapeHtml(p.category || "")}" required />
            </label>
            <label class="ppk-label">Price (KES)
              <input class="ppk-field" name="price" type="number" min="0" step="1" value="${
                p.price ?? ""
              }" required />
            </label>
            <label class="ppk-label">Stock
              <input class="ppk-field" name="stock" type="number" min="0" step="1" value="${
                p.stock ?? 0
              }" required />
            </label>
            <label class="ppk-label">Featured
              <select class="ppk-select" name="featured">
                <option value="false" ${p.featured ? "" : "selected"}>No</option>
                <option value="true" ${p.featured ? "selected" : ""}>Yes</option>
              </select>
            </label>
            <label class="ppk-label ppk-label-full">Description
              <textarea class="ppk-textarea" name="description" required>${escapeHtml(
                p.description || ""
              )}</textarea>
            </label>
            <label class="ppk-label ppk-label-full">Image URLs (one per line)
              <textarea class="ppk-textarea" name="images" placeholder="/images/laptop-silver.jpg">${escapeHtml(
                (p.images || []).join("\n")
              )}</textarea>
            </label>
            <label class="ppk-label ppk-label-full">Specs (JSON)
              <textarea class="ppk-textarea" name="specs" placeholder='{"Screen":"14 inch"}'>${escapeHtml(
                JSON.stringify(p.specs || {}, null, 2)
              )}</textarea>
            </label>
          </div>
          <div style="margin-top:14px; display:flex; gap:10px; flex-wrap:wrap;">
            <button class="ppk-btn ppk-btn-primary" type="submit">${
              p.id ? "Save changes" : "Create product"
            }</button>
            <button class="ppk-btn" type="button" id="product-editor-cancel">Cancel</button>
          </div>
        </form>
      </div>
    `;
  }

  function renderAdminOrders() {
    return `
      <div class="ppk-panel">
        <div class="ppk-section-head"><h2>Orders</h2></div>
        <div class="ppk-metrics">
          <div class="ppk-metric"><span>Total orders</span><strong>${state.adminOrders.length}</strong></div>
          <div class="ppk-metric"><span>Paid</span><strong>${state.adminOrders.filter((o) => o.paymentStatus === "paid").length}</strong></div>
          <div class="ppk-metric"><span>Unpaid</span><strong>${state.adminOrders.filter((o) => o.paymentStatus !== "paid").length}</strong></div>
        </div>
        <div class="ppk-admin-table-wrap">
          <table class="ppk-admin-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Total</th>
                <th>Method</th>
                <th>Payment</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${
                state.adminOrders.length
                  ? state.adminOrders
                      .map(
                        (o) => `
                  <tr>
                    <td><code>${escapeHtml(o.reference)}</code></td>
                    <td>
                      <div>${escapeHtml(o.name)}</div>
                      <div class="ppk-order-meta">${escapeHtml(o.email)}</div>
                    </td>
                    <td>${o.items.length} item${o.items.length === 1 ? "" : "s"}</td>
                    <td>${money(o.total)}</td>
                    <td><span class="ppk-method-tag">${escapeHtml(o.paymentMethod)}</span></td>
                    <td>
                      <span class="ppk-status-pill ppk-status-${escapeHtml(
                        (o.paymentStatus || "").toLowerCase()
                      )}">${escapeHtml(o.paymentStatus)}</span>
                    </td>
                    <td>
                      ${
                        o.paymentMethod === "offline"
                          ? `<button class="ppk-btn ppk-btn-sm" data-admin-toggle-payment="${escapeHtml(
                              o.reference
                            )}" data-current="${escapeHtml(o.paymentStatus)}">
                              ${o.paymentStatus === "paid" ? "Mark unpaid" : "Mark paid"}
                            </button>`
                          : ""
                      }
                    </td>
                  </tr>
                `
                      )
                      .join("")
                  : `<tr><td colspan="7"><div class="ppk-empty">No orders yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderAdminAnalytics() {
    const a = state.adminAnalytics;
    if (!a) return `<div class="ppk-panel"><div class="ppk-empty">Loading analytics…</div></div>`;
    return `
      <div class="ppk-panel">
        <div class="ppk-section-head"><h2>Analytics</h2></div>
        <div class="ppk-metrics">
          <div class="ppk-metric"><span>Total visits</span><strong>${a.totalVisits}</strong></div>
          <div class="ppk-metric"><span>Unique visitors</span><strong>${a.uniqueVisitors}</strong></div>
        </div>
        <h3 style="font-size:14px; margin:16px 0 8px;">Top pages</h3>
        <div class="ppk-admin-table-wrap">
          <table class="ppk-admin-table">
            <thead><tr><th>Path</th><th>Views</th></tr></thead>
            <tbody>
              ${
                a.topPages.length
                  ? a.topPages
                      .map(
                        (p) => `<tr><td><code>${escapeHtml(p.path)}</code></td><td>${p.views}</td></tr>`
                      )
                      .join("")
                  : `<tr><td colspan="2"><div class="ppk-empty">No page visits yet.</div></td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderAdminSettings() {
    const accent = state.adminSettings?.accentColor || state.settings.accentColor;
    return `
      <div class="ppk-panel">
        <div class="ppk-section-head"><h2>Store settings</h2></div>
        <form id="admin-settings-form">
          <label class="ppk-label">Accent color
            <input type="color" name="accentColor" value="${escapeHtml(accent)}" style="width:70px;height:42px;padding:3px;border:1px solid var(--ppk-border);border-radius:6px;background:#fff;" />
          </label>
          <button class="ppk-btn ppk-btn-primary" type="submit" style="margin-top:14px;">Save settings</button>
        </form>
      </div>
    `;
  }

  // ---------- Master render ----------
  function render() {
    if (state.route === "/checkout") {
      app.innerHTML = renderCheckout();
    } else if (state.route === "/compare") {
      app.innerHTML = renderComparePage();
    } else if (state.route.startsWith("/product/")) {
      app.innerHTML = renderDetail();
      loadSimilarProducts();
      scrollAssistantToBottom();
    } else if (state.route === "/admin") {
      app.innerHTML = renderAdmin();
    } else {
      app.innerHTML = renderHome();
    }
    attachCommonListeners();
  }

  // ---------- Data loading ----------
  async function loadInitial() {
    try {
      const [products, settings] = await Promise.all([
        api("/api/products"),
        api("/api/settings"),
      ]);
      state.products = products;
      state.settings = settings;
      applyAccentColor(settings.accentColor || "#2469c9");
      applyFilters();
      trackVisit(location.pathname);
    } catch (err) {
      console.error(err);
      app.innerHTML = `<div class="page-loading"><span>Could not load the showroom. Please refresh.</span></div>`;
      return;
    }
    handleRoute();
  }

  async function loadProductDetail() {
    try {
      const product = await api(`/api/products/${encodeURIComponent(state.productId)}`);
      state.selectedProduct = product;
      state.galleryIndex = 0;
      state.assistantMessages = [];
      render();
    } catch (err) {
      state.selectedProduct = null;
      render();
    }
  }

  async function loadSimilarProducts() {
    if (!state.productId) return;
    try {
      const similar = await api(`/api/products/${encodeURIComponent(state.productId)}/similar`);
      const grid = document.querySelector("#similar-grid");
      if (!grid) return;
      grid.innerHTML = similar.length
        ? similar.map(renderProductCard).join("")
        : `<div class="ppk-empty">No similar laptops found.</div>`;
    } catch {
      /* ignore */
    }
  }

  function applyFilters() {
    const search = (state.search || "").toLowerCase().trim();
    const category = (state.category || "").toLowerCase().trim();
    state.filteredProducts = state.products.filter((p) => {
      const haystack = [
        p.name,
        p.brand,
        p.category,
        p.description,
        ...Object.values(p.specs || {}),
      ]
        .join(" ")
        .toLowerCase();
      const matchesSearch = !search || haystack.includes(search);
      const matchesCategory = !category || (p.category || "").toLowerCase() === category;
      return matchesSearch && matchesCategory;
    });
    state.gridTitle = search || category ? "Search results" : "This Week's Best-sellers";
  }

  function applyAccentColor(color) {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
    document.documentElement.style.setProperty("--ppk-accent", color);
    document.documentElement.style.setProperty("--accent", color);
  }

  async function trackVisit(path) {
    try {
      await api("/api/track", {
        method: "POST",
        body: JSON.stringify({ visitorId: state.visitorId, path }),
      });
    } catch {
      /* ignore */
    }
  }

  function scrollAssistantToBottom() {
    const box = document.querySelector("#assistant-messages");
    if (box) box.scrollTop = box.scrollHeight;
  }

  // ---------- Event listeners ----------
  let listenersAttached = false;

  function attachCommonListeners() {
    if (listenersAttached) return;
    listenersAttached = true;

    document.addEventListener("click", handleGlobalClick);
    document.addEventListener("submit", handleGlobalSubmit);
    document.addEventListener("input", handleGlobalInput);
    document.addEventListener("change", handleGlobalChange);
  }

  function handleGlobalChange(e) {
    const cmp = e.target.closest("[data-compare-toggle]");
    if (cmp) {
      e.stopPropagation();
      toggleCompare(cmp.dataset.compareToggle);
      return;
    }
  }

  function handleGlobalClick(e) {
    // Contact FAB
    const fabToggle = e.target.closest("#contact-fab-toggle");
    if (fabToggle) {
      state.contactFabOpen = !state.contactFabOpen;
      render();
      return;
    }
    if (!e.target.closest("#contact-fab") && state.contactFabOpen) {
      state.contactFabOpen = false;
      render();
      return;
    }

    // Cart drawer
    if (e.target.closest("#open-cart-btn")) {
      state.cartDrawerOpen = true;
      render();
      return;
    }
    if (e.target.closest("#close-cart-btn") || e.target.closest("#cart-backdrop")) {
      state.cartDrawerOpen = false;
      render();
      return;
    }
    if (e.target.closest("#drawer-checkout-btn")) {
      state.cartDrawerOpen = false;
      navigate("/checkout");
      return;
    }

    // Compare
    const cmpRemove = e.target.closest("[data-compare-remove]");
    if (cmpRemove) {
      e.preventDefault();
      toggleCompare(cmpRemove.dataset.compareRemove);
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

    const scrollEl = e.target.closest("[data-scroll]");
    if (scrollEl) {
      e.preventDefault();
      document.getElementById(scrollEl.dataset.scroll)?.scrollIntoView({ behavior: "smooth" });
      return;
    }

    const catBtn = e.target.closest("[data-category]");
    if (catBtn) {
      e.preventDefault();
      state.category = catBtn.dataset.category || "";
      applyFilters();
      render();
      return;
    }

    if (e.target.closest("#add-to-cart-btn")) {
      const qty = Number(document.querySelector("#qty-input")?.value || 1);
      addToCart(state.productId, qty);
      return;
    }
    if (e.target.closest("#buy-now-btn")) {
      const qty = Number(document.querySelector("#qty-input")?.value || 1);
      addToCart(state.productId, qty);
      navigate("/checkout");
      return;
    }
    if (e.target.closest("#qty-dec")) {
      const input = document.querySelector("#qty-input");
      input.value = Math.max(1, Number(input.value) - 1);
      return;
    }
    if (e.target.closest("#qty-inc")) {
      const input = document.querySelector("#qty-input");
      const max = Number(input.max || 99);
      input.value = Math.min(max, Number(input.value) + 1);
      return;
    }
    if (e.target.closest("#gallery-prev")) {
      const imgs = state.selectedProduct.images || [];
      state.galleryIndex = (state.galleryIndex - 1 + imgs.length) % imgs.length;
      render();
      return;
    }
    if (e.target.closest("#gallery-next")) {
      const imgs = state.selectedProduct.images || [];
      state.galleryIndex = (state.galleryIndex + 1) % imgs.length;
      render();
      return;
    }
    const thumb = e.target.closest("[data-gallery-index]");
    if (thumb) {
      state.galleryIndex = Number(thumb.dataset.galleryIndex);
      render();
      return;
    }

    const dec = e.target.closest("[data-cart-dec]");
    if (dec) {
      const item = state.cart.find((i) => i.productId === dec.dataset.cartDec);
      if (item) updateCartQty(item.productId, item.quantity - 1);
      return;
    }
    const inc = e.target.closest("[data-cart-inc]");
    if (inc) {
      const item = state.cart.find((i) => i.productId === inc.dataset.cartInc);
      if (item) updateCartQty(item.productId, item.quantity + 1);
      return;
    }
    const rem = e.target.closest("[data-cart-remove]");
    if (rem) {
      removeFromCart(rem.dataset.cartRemove);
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

    const adminTab = e.target.closest("[data-admin-tab]");
    if (adminTab) {
      state.adminTab = adminTab.dataset.adminTab;
      loadAdminTab();
      return;
    }
    if (e.target.closest("#admin-logout-btn")) {
      adminLogout();
      return;
    }
    if (e.target.closest("#admin-new-product-btn")) {
      state.adminEditing = {
        name: "",
        brand: "",
        category: "",
        price: 0,
        stock: 0,
        description: "",
        images: [],
        specs: {},
        featured: false,
      };
      render();
      return;
    }
    const editBtn = e.target.closest("[data-admin-edit-product]");
    if (editBtn) {
      const p = state.adminProducts.find((x) => x.id === editBtn.dataset.adminEditProduct);
      if (p) {
        state.adminEditing = { ...p };
        render();
      }
      return;
    }
    const delBtn = e.target.closest("[data-admin-delete-product]");
    if (delBtn) {
      deleteAdminProduct(delBtn.dataset.adminDeleteProduct);
      return;
    }
    if (e.target.closest("#product-editor-cancel")) {
      state.adminEditing = null;
      render();
      return;
    }
    const payToggle = e.target.closest("[data-admin-toggle-payment]");
    if (payToggle) {
      toggleOfflinePayment(payToggle.dataset.adminTogglePayment, payToggle.dataset.current);
      return;
    }
  }

  function handleGlobalSubmit(e) {
    if (e.target.id === "search-form") {
      e.preventDefault();
      state.search = document.querySelector("#search-input").value.trim();
      applyFilters();
      if (state.route !== "/") {
        navigate("/");
      } else {
        render();
        document.getElementById("products")?.scrollIntoView({ behavior: "smooth" });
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
    if (e.target.id === "admin-login-form") {
      e.preventDefault();
      adminLogin(e.target);
      return;
    }
    if (e.target.id === "product-editor-form") {
      e.preventDefault();
      saveProduct(e.target);
      return;
    }
    if (e.target.id === "admin-settings-form") {
      e.preventDefault();
      saveSettings(e.target);
      return;
    }
  }

  function handleGlobalInput(e) {
    if (e.target.id === "search-input") {
      state.search = e.target.value;
      if (state.route === "/") {
        applyFilters();
        const grid = document.querySelector("#products");
        if (grid) {
          const html =
            renderFilterbar() + renderProductGrid(state.filteredProducts, state.gridTitle);
          grid.outerHTML = html;
        }
      }
    }
  }

  // ---------- AI Compare ----------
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

  // ---------- Checkout ----------
  async function submitOrder(form) {
    if (state.checkoutSubmitting) return;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!state.cart.length) {
      toast("Your cart is empty.", "error");
      return;
    }
    state.checkoutSubmitting = true;
    render();
    try {
      const body = {
        name: data.name,
        email: data.email,
        phone: data.phone,
        deliveryAddress: data.deliveryAddress,
        paymentMethod: data.paymentMethod,
        items: state.cart.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      };
      const order = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify(body),
      });
      state.orderResult = order;
      state.paymentStatus = order.paymentStatus;
      state.paymentMessage =
        order.paymentMethod === "mpesa"
          ? "Order placed. Tap 'Pay with M-Pesa' to receive the STK prompt."
          : "Order placed. We'll contact you for offline payment.";
      setOrderReference(order.reference);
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
      if (res.paymentStatus === "paid") {
        state.paymentMessage = "Payment confirmed. Thank you!";
      } else if (res.paymentStatus === "failed") {
        state.paymentMessage = "Payment failed. You can try again.";
      } else {
        state.paymentMessage = "Still waiting for confirmation.";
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
          `/api/orders/${encodeURIComponent(state.orderResult.reference)}/payment`
        );
        state.paymentStatus = res.paymentStatus;
        state.orderResult.paymentStatus = res.paymentStatus;
        if (res.paymentStatus === "paid") {
          clearInterval(pollTimer);
          state.paymentMessage = "Payment confirmed. Thank you!";
          render();
        } else if (res.paymentStatus === "failed") {
          clearInterval(pollTimer);
          state.paymentMessage = "Payment failed. You can try again.";
          render();
        }
      } catch {
        /* ignore */
      }
    }, 5000);
  }

  // ---------- Assistant ----------
  async function askAssistant() {
    const input = document.querySelector("#assistant-input");
    const message = (input?.value || "").trim();
    if (!message || state.assistantLoading) return;
    state.assistantMessages.push({ role: "user", text: message });
    state.assistantLoading = true;
    render();
    try {
      const res = await api("/api/assistant/chat", {
        method: "POST",
        body: JSON.stringify({ productId: state.productId, message }),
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

  // ---------- Admin ----------
  async function initAdmin() {
    state.adminSession = null;
    state.adminAuthed = false;
    state.adminLoginError = "";
    try {
      const session = await api("/api/admin/session");
      state.adminSession = session;
      state.adminAuthed = Boolean(session.authenticated);
      if (state.adminAuthed) {
        await loadAdminTab();
      } else {
        render();
      }
    } catch (err) {
      state.adminSession = { configured: true, authenticated: false };
      render();
    }
  }

  async function adminLogin(form) {
    const data = Object.fromEntries(new FormData(form).entries());
    state.adminLoginError = "";
    render();
    try {
      await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username: data.username, password: data.password }),
      });
      await initAdmin();
    } catch (err) {
      state.adminLoginError = err.message || "Sign in failed.";
      render();
    }
  }

  async function adminLogout() {
    try {
      await api("/api/admin/logout", { method: "POST", body: "{}" });
    } catch {
      /* ignore */
    }
    state.adminAuthed = false;
    state.adminSession = { configured: true, authenticated: false };
    render();
  }

  async function loadAdminTab() {
    state.adminLoading = true;
    render();
    try {
      if (state.adminTab === "products") {
        state.adminProducts = await api("/api/admin/products");
      } else if (state.adminTab === "orders") {
        state.adminOrders = await api("/api/admin/orders");
      } else if (state.adminTab === "analytics") {
        state.adminAnalytics = await api("/api/admin/analytics");
      } else if (state.adminTab === "settings") {
        state.adminSettings = await api("/api/settings");
      }
    } catch (err) {
      toast(err.message || "Could not load admin data.", "error");
    }
    state.adminLoading = false;
    render();
  }

  async function saveProduct(form) {
    const fd = new FormData(form);
    let specs = {};
    try {
      specs = JSON.parse(fd.get("specs") || "{}");
    } catch {
      toast("Specs must be valid JSON.", "error");
      return;
    }
    const images = String(fd.get("images") || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      name: String(fd.get("name") || "").trim(),
      brand: String(fd.get("brand") || "").trim(),
      category: String(fd.get("category") || "").trim(),
      price: Number(fd.get("price") || 0),
      stock: Number(fd.get("stock") || 0),
      description: String(fd.get("description") || "").trim(),
      images,
      specs,
      featured: fd.get("featured") === "true",
    };
    const isEdit = Boolean(state.adminEditing?.id);
    try {
      if (isEdit) {
        await api(`/api/admin/products/${encodeURIComponent(state.adminEditing.id)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await api("/api/admin/products", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      state.adminEditing = null;
      toast("Product saved.", "success");
      await loadAdminTab();
      try {
        state.products = await api("/api/products");
        applyFilters();
      } catch {
        /* ignore */
      }
    } catch (err) {
      toast(err.message || "Could not save product.", "error");
    }
  }

  async function deleteAdminProduct(id) {
    if (!confirm("Delete this product?")) return;
    try {
      await api(`/api/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast("Product deleted.", "success");
      await loadAdminTab();
      state.products = await api("/api/products");
      applyFilters();
    } catch (err) {
      toast(err.message || "Could not delete product.", "error");
    }
  }

  async function toggleOfflinePayment(reference, current) {
    const next = current === "paid" ? "unpaid" : "paid";
    try {
      await api(`/api/admin/orders/${encodeURIComponent(reference)}/payment`, {
        method: "PUT",
        body: JSON.stringify({ paymentStatus: next }),
      });
      toast(`Marked ${next}.`, "success");
      await loadAdminTab();
    } catch (err) {
      toast(err.message || "Could not update payment.", "error");
    }
  }

  async function saveSettings(form) {
    const fd = new FormData(form);
    try {
      const res = await api("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ accentColor: String(fd.get("accentColor") || "") }),
      });
      state.settings.accentColor = res.accentColor;
      applyAccentColor(res.accentColor);
      toast("Settings saved.", "success");
      await loadAdminTab();
    } catch (err) {
      toast(err.message || "Could not save settings.", "error");
    }
  }

  // ---------- Boot ----------
  loadInitial();
})();
