// Records visits to the server-rendered pages (guides, about, contact and so on).
(() => {
  try {
    let id = localStorage.getItem("synkline-visitor");
    if (!id || id.length < 16) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, "");
      localStorage.setItem("synkline-visitor", id);
    }
    const send = (kind) => fetch("/api/track", {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: id, path: location.pathname, kind, referrer: document.referrer,
        screen: `${screen.width}x${screen.height}`, language: navigator.language }),
    }).catch(() => {});
    send("view");
    document.addEventListener("click", (e) => { if (e.target.closest('a[href*="wa.me"]')) send("whatsapp"); });
  } catch {}
})();
