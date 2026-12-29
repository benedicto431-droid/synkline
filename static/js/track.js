(function () {
  var key = Math.random().toString(36).slice(2, 14);
  var path = location.pathname.indexOf('/reset') === 0 ? '/reset-password' : location.pathname + (location.pathname === '/products' ? location.search : '');
  function send(kind, extra) {
    var body = JSON.stringify(Object.assign({ kind: kind, path: path, key: key }, extra));
    return fetch('/api/track', { method: 'POST', body: body, keepalive: true }).catch(function () {});
  }
  send('view');
  var since = Date.now();
  function flush() {
    var s = Math.round((Date.now() - since) / 1000);
    since = Date.now();
    if (s > 0) send('time', { seconds: Math.min(s, 60) });
  }
  setInterval(function () { if (!document.hidden) flush(); }, 15000);
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); else since = Date.now(); });
  window.addEventListener('error', function (e) { send('problem', { detail: 'Script error: ' + e.message }); });
  window.addEventListener('unhandledrejection', function (e) { send('problem', { detail: 'Script error: ' + e.reason }); });
  if (typeof saveCart === 'function') {
    var original = saveCart;
    window.saveCart = function (cart) {
      var before = {};
      try { JSON.parse(localStorage.getItem(CART_KEY) || '[]').forEach(function (i) { before[i.id] = i; }); } catch (e) {}
      cart.forEach(function (i) {
        var had = before[i.id] ? before[i.id].quantity : 0;
        if (i.quantity !== had) send('cart', { detail: i.name + ': ' + had + ' → ' + i.quantity });
        delete before[i.id];
      });
      Object.keys(before).forEach(function (id) { send('cart', { detail: 'Removed ' + before[id].name }); });
      original(cart);
    };
  }
})();
