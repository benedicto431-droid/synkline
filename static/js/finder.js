// "Help me choose": three questions, then up to three laptops with reasons.
(() => {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n) => `KES ${Number(n).toLocaleString("en-KE")}`;
  const USES = {
    study: { label: "School, browsing and documents", ram: 8, cpu: 1 },
    office: { label: "Office and business work", ram: 8, cpu: 2 },
    code: { label: "Programming and data", ram: 16, cpu: 2 },
    design: { label: "Video, design and gaming", ram: 16, cpu: 3 },
  };
  const BUDGETS = { a: ["Under KES 30,000", 0, 30000], b: ["KES 30,000 to 60,000", 30000, 60000], c: ["KES 60,000 to 100,000", 60000, 100000], d: ["Over KES 100,000", 100000, Infinity], any: ["Not sure yet", 0, Infinity] };
  const SIZES = { any: "Any size", small: "Small and easy to carry (14 inch or less)", big: "Big screen (15 inch or more)" };
  let dialog, products, answers = {}, step = 0;

  const read = (p) => {
    const specs = p.specs || {};
    const chip = `${specs.Processor || ""} ${p.name}`.toLowerCase();
    return {
      ram: parseInt((specs.Memory || "").match(/(\d+)\s*gb/i)?.[1] || 0, 10),
      cpu: /i[79]\b|i[79]-|ryzen\s*[79]|ultra\s*[79]|m\d\s*(pro|max)/.test(chip) ? 3 : /i5\b|i5-|ryzen\s*5|ultra\s*5|\bm\d\b/.test(chip) ? 2 : /i3\b|i3-|ryzen\s*3/.test(chip) ? 1 : 0,
      screen: parseFloat(specs.Screen) || 0,
      ssd: /ssd/i.test(specs.Storage || ""),
    };
  };

  function rank() {
    const need = USES[answers.use];
    const [, min, max] = BUDGETS[answers.budget];
    const stocked = products.filter((p) => p.stock > 0);
    let pool = stocked.filter((p) => p.price >= min && p.price <= max);
    let note = "";
    if (!pool.length) {
      // Nothing in that range: show the nearest prices and say so.
      const target = max === Infinity ? min : max;
      pool = [...stocked].sort((a, b) => Math.abs(a.price - target) - Math.abs(b.price - target)).slice(0, 3);
      note = "Nothing in stock is in that budget right now. These are the closest in price.";
    }
    const list = pool.map((p) => {
      const s = read(p), good = [], weak = [];
      let score = 0;
      if (!s.ram) weak.push("Memory size is not listed, so ask us");
      else if (s.ram >= need.ram) { score += 4; good.push(`${s.ram} GB memory is enough for this`); }
      else weak.push(`${s.ram} GB memory; ${need.ram} GB is better for this`);
      if (!s.cpu) weak.push("Ask us how fast its processor is");
      else if (s.cpu >= need.cpu) { score += 4; good.push(`${p.specs?.Processor || "Its processor"} suits this work`); }
      else weak.push("Its processor is on the slow side for this");
      if (s.ssd) { score += 1; good.push("SSD storage, so it starts quickly"); }
      const size = answers.size;
      if (size !== "any" && s.screen) {
        if (size === "small" ? s.screen <= 14.1 : s.screen >= 15) { score += 2; good.push(`${s.screen} inch screen, as you wanted`); }
        else weak.push(`${s.screen} inch screen, not the size you picked`);
      }
      return { p, good, weak, score };
    }).sort((a, b) => b.score - a.score || a.p.price - b.p.price).slice(0, 3);
    return { list, note };
  }

  function draw() {
    const questions = [
      ["use", "What will you mainly use it for?", Object.entries(USES).map(([k, v]) => [k, v.label])],
      ["budget", "What is your budget?", Object.entries(BUDGETS).map(([k, v]) => [k, v[0]])],
      ["size", "What size do you prefer?", Object.entries(SIZES)],
    ];
    let html;
    if (step < 3) {
      const [key, title, options] = questions[step];
      html = `<p class="ppk-finder-step">Question ${step + 1} of 3</p><h2>${title}</h2>
        <div class="ppk-finder-options">${options.map(([v, label]) => `<button type="button" data-answer="${key}:${v}">${esc(label)}</button>`).join("")}</div>`;
    } else {
      const { list, note } = rank();
      html = `<h2>Our suggestions</h2>${note ? `<p>${note}</p>` : ""}${list.length ? list.map(({ p, good, weak }, i) => `<article class="ppk-finder-pick">
          <img src="${esc(p.images?.[0] || "")}" alt="" onerror="this.style.visibility='hidden'">
          <div>${i === 0 ? `<span class="ppk-finder-best">Best match</span>` : ""}<h3><a href="/product/${encodeURIComponent(p.id)}">${esc(p.name)}</a></h3><b>${money(p.price)}</b>
          ${p.condition || p.warranty ? `<div>${esc([p.condition, p.warranty && `Warranty: ${p.warranty}`].filter(Boolean).join(" · "))}</div>` : ""}
          <ul>${good.map((t) => `<li>✓ ${esc(t)}</li>`).join("")}${weak.map((t) => `<li class="weak">! ${esc(t)}</li>`).join("")}</ul></div></article>`).join("") : "<p>No laptops are in stock right now. Please message us.</p>"}
        <button type="button" class="ppk-btn" data-restart>Start again</button>`;
    }
    dialog.innerHTML = `<button type="button" class="ppk-finder-close" data-finder-close aria-label="Close">×</button>${step && step < 3 ? `<button type="button" class="ppk-finder-back" data-finder-back>← Back</button>` : ""}${html}`;
  }

  async function open() {
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.className = "ppk-finder";
      document.body.appendChild(dialog);
      dialog.addEventListener("click", (e) => {
        const answer = e.target.closest("[data-answer]");
        if (answer) { const [k, v] = answer.dataset.answer.split(":"); answers[k] = v; step += 1; draw(); }
        else if (e.target.closest("[data-finder-close]")) dialog.close();
        else if (e.target.closest("[data-finder-back]")) { step -= 1; draw(); }
        else if (e.target.closest("[data-restart]")) { step = 0; answers = {}; draw(); }
      });
    }
    step = 0; answers = {};
    dialog.innerHTML = "<p>Loading…</p>";
    dialog.showModal();
    try {
      products = await (await fetch("/api/products")).json();
      draw();
    } catch {
      dialog.innerHTML = `<button type="button" class="ppk-finder-close" data-finder-close aria-label="Close">×</button><p>Could not load laptops. Please try again.</p>`;
    }
  }

  document.addEventListener("click", (e) => { if (e.target.closest("[data-finder]")) { e.preventDefault(); open(); } });
})();
