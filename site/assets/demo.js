/* Product demos: a scripted pointer drives the real screenshots.
   GSAP timelines; pointer after Magic UI "Pointer", line entry after Magic UI "Animated List".
   The demos are product content, so they play even with reduced motion (they only move a pointer and fade text). */
(() => {
  "use strict";
  const gsap = window.gsap;
  if (!gsap || !("IntersectionObserver" in window)) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Smooth scroll, as on gianlucameneghetti.com (off when the system asks for less motion)
  if (window.Lenis && !reduce) {
    const lenis = new window.Lenis({ duration: 1.15, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), smoothWheel: true, wheelMultiplier: 0.95 });
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    if (window.ScrollTrigger) lenis.on("scroll", window.ScrollTrigger.update);
    document.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
      const el = document.querySelector(a.getAttribute("href"));
      if (el) { e.preventDefault(); lenis.scrollTo(el, { offset: -64 }); }
    }));
  }

  const SVG_PTR = '<svg viewBox="0 0 20 22" aria-hidden="true"><path d="M3 1.8v16.4l4.3-4.1 2.8 6.3 2.9-1.3-2.8-6.2h6z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const SVG_OK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const wait = (s) => new Promise((r) => gsap.delayedCall(s, r));

  // Runs `script` in a loop while `host` is on screen; pauses between steps when it is not.
  function director(host, script, stopOn) {
    let visible = false, stopped = false, wake = null;
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting);
      if (visible && wake) { wake(); wake = null; }
    }, { threshold: 0.45 });
    io.observe(host);
    const gate = async () => {
      if (stopped) throw new Error("stop");
      if (!visible) await new Promise((r) => (wake = r));
      if (stopped) throw new Error("stop");
    };
    const stop = () => { stopped = true; if (wake) wake(); };
    (stopOn || []).forEach(([node, ev]) => node && node.addEventListener(ev, stop, { once: true }));
    (async () => {
      await gate();
      await wait(0.5);
      try { for (;;) await script(gate); } catch (e) { /* stopped by the visitor */ }
      host.classList.add("dm-off");
    })();
  }

  function pointer(layer) {
    const p = el("div", "dm-ptr", SVG_PTR);
    const ring = el("span", "dm-ring");
    layer.append(ring, p);
    gsap.set(p, { left: "50%", top: "104%", autoAlpha: 0, scale: 0.6 });
    const api = {
      show: () => gsap.to(p, { autoAlpha: 1, scale: 1, duration: 0.35, ease: "back.out(2)" }),
      hide: () => gsap.to(p, { autoAlpha: 0, scale: 0.6, duration: 0.3, ease: "power2.in" }),
      to: (x, y, d = 0.9) => gsap.to(p, { left: x + "%", top: y + "%", duration: d, ease: "power3.inOut" }),
      toEl: (node, d) => { const a = layer.getBoundingClientRect(), b = node.getBoundingClientRect(); return api.to(((b.left + b.width / 2 - a.left) / a.width) * 100, ((b.top + b.height / 2 - a.top) / a.height) * 100, d); },
      async click() {
        gsap.set(ring, { left: p.style.left, top: p.style.top, scale: 0.2, autoAlpha: 0.55 });
        gsap.to(ring, { scale: 1, autoAlpha: 0, duration: 0.55, ease: "power2.out" });
        await gsap.timeline().to(p, { scale: 0.82, duration: 0.09, ease: "power2.out" }).to(p, { scale: 1, duration: 0.3, ease: "back.out(3)" });
      },
    };
    return api;
  }

  // The recording view: header with timer and Stop, speaker chips, transcript lines.
  function recorder(layer, cls, people) {
    const r = el("div", "dm-rec " + cls);
    r.innerHTML = '<div class="dm-h"><span class="dm-l"><span class="tally"></span>Recording<span class="dm-tc">00:00</span></span><span class="dm-stop"><i></i>Stop</span></div>' +
      '<div class="people">' + people.map(([n, i]) => `<span class="pp" data-p="${n}"><b>${i}</b>${n}<span class="vu"><i></i><i></i><i></i></span></span>`).join("") + "</div><div class=\"dm-lines\"></div>";
    layer.append(r);
    const tc = r.querySelector(".dm-tc"), list = r.querySelector(".dm-lines"), chips = [...r.querySelectorAll(".pp")];
    let secs = 0, tick = null;
    gsap.set(r, { autoAlpha: 0 });
    const talk = (who) => chips.forEach((c) => c.classList.toggle("talk", !!who && who.split(" + ").includes(c.dataset.p)));
    return {
      stop: r.querySelector(".dm-stop"),
      async open(ox, oy) {
        list.innerHTML = ""; secs = 0; tc.textContent = "00:00"; r.classList.add("live");
        tick = setInterval(() => { secs++; tc.textContent = `00:${String(secs).padStart(2, "0")}`; }, 1000);
        gsap.set(r, { transformOrigin: `${ox}% ${oy}%` });
        await gsap.fromTo(r, { autoAlpha: 0, scale: 0.9, filter: "blur(6px)" }, { autoAlpha: 1, scale: 1, filter: "blur(0px)", duration: 0.6, ease: "expo.out" });
      },
      async close() {
        clearInterval(tick); talk(null); r.classList.remove("live");
        await gsap.to(r, { autoAlpha: 0, scale: 0.96, filter: "blur(4px)", duration: 0.4, ease: "power2.in" });
      },
      async say(gate, t, who, text, keep) {
        await gate();
        const ln = el("div", "ln", `<span class="t mono">${t}</span><span class="who">${who}</span><span class="tx"></span>`);
        const tx = ln.querySelector(".tx");
        const words = text.split(" ").map((w) => { const s = el("span", "dm-w", w); tx.append(s, " "); return s; });
        list.append(ln);
        // Animated List entry: scale from the top edge with a stiff spring
        gsap.fromTo(ln, { autoAlpha: 0, scale: 0.94, y: 8, transformOrigin: "50% 0" }, { autoAlpha: 1, scale: 1, y: 0, duration: 0.5, ease: "back.out(1.4)" });
        const old = [...list.children].slice(0, -keep);
        old.forEach((o) => gsap.to(o, { autoAlpha: 0, height: 0, paddingTop: 0, paddingBottom: 0, duration: 0.45, ease: "power2.inOut", onComplete: () => o.remove() }));
        talk(who);
        let cur = null;
        await gsap.to(words, { opacity: 1, filter: "blur(0px)", duration: 0.22, ease: "power1.out",
          stagger: { each: 0.11, onStart() { if (cur) cur.classList.remove("caret"); cur = this.targets()[0]; cur.classList.add("caret"); } } });
        await wait(0.25);
        if (cur) cur.classList.remove("caret");
        talk(null);
        await wait(0.35);
      },
    };
  }

  function toast(layer, html) {
    const n = el("div", "dm-toast", SVG_OK + html);
    layer.append(n);
    gsap.set(n, { autoAlpha: 0, y: 12 });
    return async () => {
      await gsap.to(n, { autoAlpha: 1, y: 0, duration: 0.45, ease: "back.out(1.6)" });
      await wait(1.6);
      await gsap.to(n, { autoAlpha: 0, y: 8, duration: 0.35, ease: "power2.in" });
    };
  }

  // 1. Showcase: record, transcribe, then walk through Calendar and Action items
  const win = document.getElementById("window");
  const tablist = document.querySelector('.showcase [role="tablist"]');
  if (win && tablist) {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const layer = el("div", "dm");
    layer.setAttribute("aria-hidden", "true");
    win.append(layer);
    const ptr = pointer(layer);
    const rec = recorder(layer, "dm-win", [["You", "Y"], ["Marco", "M"], ["Sara", "S"]]);
    const synced = toast(layer, "2 action items synced to Notion");
    const P = { record: [79.2, 45.8], calendar: [63.2, 39.5], event: [32.9, 58.6], tasksNav: [2.1, 23.7], sync: [86.2, 20.9], homeNav: [2.1, 14.9] };
    director(win, async (gate) => {
      tabs[0].click();
      await gate(); ptr.show(); await ptr.to(...P.record, 1.1);
      await ptr.click();
      await rec.open(P.record[0], P.record[1]);
      ptr.to(93, 90, 0.8);
      await rec.say(gate, "00:02", "You", "Let's lock the Windows release for Friday.", 4);
      await rec.say(gate, "00:06", "Marco", "Parakeet int8 keeps up with a 60-minute call on CPU.", 4);
      await rec.say(gate, "00:11", "Sara", "I'll sync the action items to Notion after this.", 4);
      await rec.say(gate, "00:15", "You + Sara", "Then Friday it is.", 4);
      await gate(); await ptr.toEl(rec.stop, 0.8); await ptr.click(); await rec.close();
      await gate(); await ptr.to(...P.calendar); await ptr.click(); tabs[1].click();
      await wait(0.9); await gate(); await ptr.to(...P.event, 1); await wait(1.1);
      await gate(); await ptr.to(...P.tasksNav, 1.1); await ptr.click(); tabs[2].click();
      await wait(0.8); await gate(); await ptr.to(...P.sync, 1.1); await ptr.click(); await synced();
      await gate(); await ptr.to(...P.homeNav, 1.1); await ptr.click(); tabs[0].click();
      await wait(0.4); ptr.hide(); await ptr.to(50, 104, 0.01); await wait(2.4);
    }, [[tablist, "pointerdown"], [tablist, "keydown"]]);
  }

  // 2. Capture panel: Record now opens the live transcript
  const frame = document.querySelector(".dm-frame");
  if (frame) {
    const layer = el("div", "dm");
    layer.setAttribute("aria-hidden", "true");
    frame.append(layer);
    const ptr = pointer(layer);
    const rec = recorder(layer, "dm-cap", [["You", "Y"], ["Others", "O"]]);
    director(frame, async (gate) => {
      const btn = frame.querySelector(".ui-recbtn");
      const a = frame.getBoundingClientRect(), b = btn.getBoundingClientRect();
      const bx = ((b.left + b.width / 2 - a.left) / a.width) * 100, by = ((b.top + b.height / 2 - a.top) / a.height) * 100;
      await gate(); ptr.show(); await ptr.to(bx, by, 1);
      await ptr.click();
      await rec.open(bx, by);
      ptr.to(88, 96, 0.7);
      await rec.say(gate, "00:01", "You", "Can you share the Q4 numbers before Friday?", 3);
      await rec.say(gate, "00:05", "Others", "Sure, I'll send the deck after this call.", 3);
      await rec.say(gate, "00:09", "You", "Great, Meetily has the action item.", 3);
      await gate(); await ptr.toEl(rec.stop, 0.7); await ptr.click(); await rec.close();
      ptr.hide(); await ptr.to(50, 104, 0.01); await wait(2.2);
    });
  }

  // 3. Built in the open: people arrive one by one, avatars drop into the stack
  const oss = document.querySelector(".oss-grid");
  if (oss && window.ScrollTrigger) {
    gsap.registerPlugin(window.ScrollTrigger);
    const tl = gsap.timeline({ scrollTrigger: { trigger: oss, start: "top 78%", once: true } });
    tl.from(".repo", { y: 24, clearProps: "transform", autoAlpha: 0, duration: 0.7, stagger: 0.12, ease: "expo.out" })
      .from(".who-card", { x: 24, autoAlpha: 0, duration: 0.6, stagger: 0.09, ease: "expo.out" }, 0.15)
      .from(".who-card img", { scale: 0.6, duration: 0.6, stagger: 0.09, ease: "back.out(2.2)" }, 0.2)
      .from(".ava-stack a", { y: -14, autoAlpha: 0, duration: 0.5, stagger: 0.06, ease: "back.out(2.4)" }, 0.45);
  }
})();
