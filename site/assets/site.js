(() => {
  "use strict";
  const REPO = "ApexMene/meetily";
  const RELEASES = `https://github.com/${REPO}/releases`;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Header hairline once the page scrolls
  const top = document.querySelector(".top");
  if (top) {
    const onScroll = () => top.classList.toggle("scrolled", window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  // Screen tabs (WAI-ARIA tabs pattern)
  const tablist = document.querySelector('[role="tablist"]');
  if (tablist) {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const panels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
    // Hidden screens are lazy: fetch them before the first switch so it never shows an empty frame.
    panels.forEach((p) => p.querySelector("img")?.setAttribute("loading", "eager"));
    let swap = 0;
    const select = (tab, focus) => {
      const next = panels[tabs.indexOf(tab)];
      const prev = panels.filter((p) => !p.hidden && p !== next);
      tabs.forEach((t) => { const on = t === tab; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; });
      clearTimeout(swap);
      panels.forEach((p) => p.classList.remove("entering", "leaving"));
      if (!next.hidden) { prev.forEach((p) => (p.hidden = true)); }
      else if (reduce) { panels.forEach((p) => (p.hidden = p !== next)); }
      else {
        // Crossfade: the new screen fades in on top; the old one hides once it is covered.
        next.hidden = false; next.classList.add("entering", "leaving");
        requestAnimationFrame(() => requestAnimationFrame(() => next.classList.remove("leaving")));
        swap = setTimeout(() => { next.classList.remove("entering"); prev.forEach((p) => (p.hidden = true)); }, 400);
      }
      if (focus) tab.focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => select(t, false));
      t.addEventListener("keydown", (e) => {
        let j = null;
        if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
        if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
        if (e.key === "Home") j = 0;
        if (e.key === "End") j = tabs.length - 1;
        if (j !== null) { e.preventDefault(); select(tabs[j], true); }
      });
    });
  }

  // Hero: one meeting plays once. Final state is the markup; this only stages it.
  const stack = document.getElementById("stack");
  const motion = !reduce && "IntersectionObserver" in window;
  // The hero demo plays even with reduced motion: it only fades text in, nothing travels.
  const heroLive = "IntersectionObserver" in window;
  if (motion) document.documentElement.classList.add("js-motion");
  if (heroLive) {
    document.documentElement.classList.add("js-hero");
    const st = document.querySelector(".strike");
    if (st) requestAnimationFrame(() => requestAnimationFrame(() => st.classList.add("on")));
  }
  if (stack && heroLive) {
    const steps = [...stack.querySelectorAll("[data-step]")];
    const p1 = stack.querySelector(".p1");
    const p2 = stack.querySelector(".p2");
    const p3 = stack.querySelector(".p3");
    const spk = document.getElementById("spk");
    const tc = document.getElementById("tc");
    const box = document.getElementById("box1");
    const named = spk.innerHTML;
    // split each line's text into words (keep inline markup such as the bookmark chip)
    const lines = steps.map((el) => {
      const txt = el.children[2];
      const words = [];
      [...txt.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.append(part); return; }
            const w = document.createElement("span"); w.className = "w"; w.textContent = part; frag.append(w); words.push(w);
          });
          n.replaceWith(frag);
        } else { n.classList.add("w"); words.push(n); }
      });
      return { el, txt, words };
    });
    stack.classList.add("play");
    spk.textContent = "Other 2";
    let sec = 14 * 60;
    const fmt = (v) => `00:${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
    tc.textContent = fmt(sec);
    const at = (ms, fn) => setTimeout(fn, ms);
    const linesBox = document.getElementById("lines");
    const POOL = [
      ["Anna Rossi", true, "I'll post the test results in the channel."],
      ["You", true, "Great. Next up: the release notes."],
      ["Others", false, "I can draft them tonight."],
      ["You + Others", true, "Okay. Same time next week?"],
      ["Anna Rossi", true, "Works for me."],
      ["You", true, "Then let's wrap there. Thanks, everyone."],
    ];
    let visible = false;
    let clock = null;
    let pool = 0;
    let started = false;
    const chips = [...stack.querySelectorAll(".pp")];
    const annaChip = stack.querySelector('.pp[data-p="Anna Rossi"] .pn');
    const talk = (who) => chips.forEach((c) => c.classList.toggle("talk", !!who && (who === c.dataset.p || (who === "You + Others" && c.dataset.p !== "Anna Rossi")) ));
    const typeWords = (txt, words, t0, who) => {
      at(t0 - 120, () => talk(who));
      txt.classList.add("caret");
      words.forEach((w, j) => at(t0 + j * 85, () => w.classList.add("on")));
      const end = t0 + words.length * 85 + 300;
      at(end, () => { txt.classList.remove("caret"); talk(null); });
      return end;
    };
    const startClock = () => {
      if (clock) return;
      clock = setInterval(() => { if (visible) { sec += 1; tc.textContent = fmt(sec); } }, 1000);
    };
    const addLine = () => {
      if (!visible || document.hidden) { at(1500, addLine); return; }
      const [who, isNamed, text] = POOL[pool++ % POOL.length];
      const ln = document.createElement("div");
      ln.className = "ln new";
      const t = document.createElement("span"); t.className = "t mono"; t.textContent = fmt(sec).slice(3);
      const w = document.createElement("span"); w.className = isNamed ? "who named" : "who"; w.textContent = who;
      const x = document.createElement("span");
      const words = text.split(" ").map((s, i) => { const sp = document.createElement("span"); sp.className = "w"; sp.textContent = s; x.append(sp); if (i < text.split(" ").length - 1) x.append(" "); return sp; });
      ln.append(t, w, x);
      linesBox.append(ln);
      // drop the oldest lines only once the box is full, so it never shows a gap or a cut line
      const live = () => [...linesBox.querySelectorAll(".ln:not(.gone)")];
      let used = live().reduce((s, l) => s + l.offsetHeight, 0);
      const room = linesBox.clientHeight || Infinity;
      const cap = matchMedia("(max-width: 960px)").matches ? 5 : 99; // mobile box grows with content
      while ((used > room || live().length > cap) && live().length > 1) {
        const old = live()[0];
        used -= old.offsetHeight;
        old.style.setProperty("--h", `${old.offsetHeight}px`);
        old.classList.add("gone");
        at(650, () => old.remove());
      }
      requestAnimationFrame(() => ln.classList.add("in"));
      const end = typeWords(x, words, 300, who);
      at(end + 2600 + Math.random() * 1400, addLine);
    };
    const run = () => {
      started = true;
      p1.classList.add("live");
      const ff = setInterval(() => { sec += 1; tc.textContent = fmt(sec); if (sec >= 14 * 60 + 21) { clearInterval(ff); startClock(); } }, 230);
      let t = 300;
      if (annaChip) annaChip.textContent = "Other 2";
      lines.forEach(({ el, txt, words }, i) => {
        at(t, () => el.classList.add("in"));
        const who = i === 1 ? "Anna Rossi" : el.children[1].textContent;
        t = typeWords(txt, words, t + 220, who) + 80;
        if (i === 1) { at(t + 250, () => { spk.innerHTML = named; spk.classList.add("named"); if (annaChip) annaChip.textContent = "Anna Rossi"; }); t += 500; }
      });
      at(t + 200, () => p2.classList.add("in"));
      at(t + 1000, () => box.classList.add("done"));
      at(t + 1500, () => p3.classList.add("in"));
      at(t + 4000, addLine);
    };
    const vis = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      p1.classList.toggle("live", visible && started);
    }, { threshold: 0.1 });
    vis.observe(stack);
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); run(); }
    }, { threshold: 0.3 });
    io.observe(stack);

    // depth on pointer (fine pointers only)
    const stage = document.getElementById("stage");
    if (stage && !reduce && window.matchMedia("(pointer: fine)").matches) {
      let raf = 0;
      stage.addEventListener("pointermove", (e) => {
        const r = stage.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          stack.classList.add("tilt");
          stack.style.transform = `rotateY(${x * 5}deg) rotateX(${-y * 4}deg)`;
        });
      });
      stage.addEventListener("pointerleave", () => { stack.style.transform = ""; stack.classList.remove("tilt"); });
    }
  } else {
    const box = document.getElementById("box1");
    if (box) box.classList.add("done");
  }

  if (motion) {
    // scroll reveal with per-row stagger
    document.querySelectorAll(".reveal").forEach((el) => {
      el.querySelectorAll(".cap, .compare tbody tr").forEach((row, i) => row.style.setProperty("--i", i));
    });
    const rio = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); rio.unobserve(e.target); } });
    }, { threshold: 0.15, rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll(".reveal").forEach((el) => rio.observe(el));
    const lio = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("live", e.isIntersecting)), { threshold: 0.1 });
    document.querySelectorAll(".caps").forEach((el) => lio.observe(el));

    // showcase window: rises and flattens with scroll
    const win = document.getElementById("window");
    if (win) {
      let ticking = false;
      const update = () => {
        ticking = false;
        const r = win.getBoundingClientRect();
        const vh = window.innerHeight;
        const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.75)));
        const e = 1 - Math.pow(1 - p, 3);
        win.style.setProperty("--rx", `${(1 - e) * 14}deg`);
        win.style.setProperty("--sc", (0.94 + e * 0.06).toFixed(4));
        win.style.setProperty("--op", (0.6 + e * 0.4).toFixed(3));
        // Once flat, drop the 3D transform so the screenshot renders at full sharpness.
        win.classList.toggle("settled", e > 0.995);
      };
      update();
      window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
      window.addEventListener("resize", update);
    }
  }

  // Latest release (GitHub API). Every link already works without it.
  const needsRelease = document.querySelector("[data-latest-exe], [data-latest-version], #release");
  if (!needsRelease) return;

  const LABELS = [
    { re: /x64-setup\.exe$/i, name: "Windows installer", note: "Windows 10/11, x64", os: "windows" },
    { re: /\.msi$/i, name: "Windows MSI", note: "Windows 10/11, x64", os: "windows" },
    { re: /\.AppImage$/i, name: "Linux AppImage", note: "Most distributions, x64", os: "linux" },
    { re: /\.deb$/i, name: "Linux .deb", note: "Debian and Ubuntu, x64", os: "linux" },
    { re: /\.rpm$/i, name: "Linux .rpm", note: "Fedora and openSUSE, x64", os: "linux" },
    { re: /\.dmg$/i, name: "macOS disk image", note: "Apple silicon", os: "mac" },
  ];
  const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
  const date = (s) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  const render = (rel) => {
    const assets = (rel.assets || [])
      .map((a) => ({ a, l: LABELS.find((l) => l.re.test(a.name)) }))
      .filter((x) => x.l);
    const exe = assets.find((x) => x.l.os === "windows");
    if (exe) document.querySelectorAll("[data-latest-exe]").forEach((el) => { el.href = exe.a.browser_download_url; });
    document.querySelectorAll("[data-latest-version]").forEach((el) => { el.textContent = rel.tag_name; });

    const box = document.getElementById("release");
    if (!box) return;
    box.querySelector("[data-tag]").textContent = rel.tag_name;
    box.querySelector("[data-date]").textContent = `Published ${date(rel.published_at)}`;
    const list = box.querySelector(".assets");
    list.textContent = "";
    if (!assets.length) {
      const li = document.createElement("li");
      li.className = "status";
      li.innerHTML = `No installers in this release. <a href="${rel.html_url}">Open it on GitHub</a>.`;
      list.append(li);
      return;
    }
    assets.forEach(({ a, l }) => {
      const li = document.createElement("li");
      li.className = "asset";
      const txt = document.createElement("div");
      const n = document.createElement("div"); n.className = "n"; n.textContent = `${l.name}`;
      const f = document.createElement("div"); f.className = "f"; f.textContent = `${a.name} · ${mb(a.size)} · ${l.note}`;
      txt.append(n, f);
      const btn = document.createElement("a");
      btn.className = l.os === "windows" ? "btn btn-primary" : "btn btn-ghost";
      btn.href = a.browser_download_url;
      btn.textContent = "Download";
      li.append(txt, btn);
      list.append(li);
    });
    const linux = document.getElementById("linux-status");
    if (linux) linux.textContent = assets.some((x) => x.l.os === "linux")
      ? "Linux packages are in the release above."
      : "Linux packages are not in a release yet. Windows is the supported platform today.";
  };

  const fail = () => {
    const box = document.getElementById("release");
    if (!box) return;
    box.querySelector("[data-tag]").textContent = "Latest release";
    box.querySelector("[data-date]").textContent = "";
    const list = box.querySelector(".assets");
    list.innerHTML = `<li class="status">Could not reach GitHub to list the files. The installers are on the <a href="${RELEASES}/latest">latest release page</a>.</li>`;
  };

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(render)
    .catch(fail);

  // Live GitHub numbers for the "Built in the open" cards
  const ghNodes = [...document.querySelectorAll("[data-gh]")];
  if (ghNodes.length) {
    const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 1 : 1).replace(/\.0$/, "") + "k" : String(n));
    const show = (node, n) => {
      if (!n && !node.dataset.fallback) { node.parentElement.hidden = true; return; }
      if (window.gsap && "IntersectionObserver" in window) {
        const o = { v: 0 };
        const io = new IntersectionObserver((es) => {
          if (!es.some((e) => e.isIntersecting)) return;
          io.disconnect();
          window.gsap.to(o, { v: n, duration: 1.6, ease: "power3.out", onUpdate: () => { node.textContent = fmt(Math.round(o.v)); } });
        }, { threshold: 0.6 });
        io.observe(node);
      } else node.textContent = fmt(n);
    };
    const repos = [...new Set(ghNodes.map((n) => n.dataset.gh.split(":")[0]))];
    repos.forEach((repo) => {
      fetch(`https://api.github.com/repos/${repo}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((d) => {
        ghNodes.filter((n) => n.dataset.gh.startsWith(repo + ":")).forEach((n) => show(n, d[n.dataset.gh.split(":")[1]] || 0));
      }).catch(() => {
        ghNodes.filter((n) => n.dataset.gh.startsWith(repo + ":")).forEach((n) => (n.dataset.fallback ? show(n, +n.dataset.fallback) : (n.parentElement.hidden = true)));
      });
    });
  }
})();
