/* handwriting.js — draw a character with the trackpad, mouse, finger or pen and insert it into a field.
 * Any <input>/<textarea> with a data-hw attribute gets a "Write by hand" button; the pad opens below it.
 * Recognition uses Google's handwriting service (needs a connection; only the strokes are sent). */
(function () {
  "use strict";
  const API = "https://inputtools.google.com/request?ime=handwriting&app=translate&dbg=0&cs=1&oe=UTF-8";
  const PEN = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 16-1 4 4-1L19 8l-3-3L5 16Z"/><path d="M14 20h6"/></svg>';
  const GRID = '<svg class="hw-grid" viewBox="0 0 100 100" aria-hidden="true"><rect x="1" y="1" width="98" height="98" rx="6"/>' +
    '<path d="M50 1V99M1 50H99"/><path class="diag" d="M1 1 99 99M99 1 1 99"/></svg>';
  let open = null; // only one pad at a time

  function attach(field) {
    if (field._hw) return;
    field._hw = true;
    const bar = document.createElement("div");
    bar.className = "hw-bar";
    bar.innerHTML = `<button type="button" class="btn small ghost hw-toggle" aria-expanded="false">${PEN}<span>Write by hand</span></button>`;
    field.insertAdjacentElement("afterend", bar);
    const btn = bar.firstElementChild;
    btn.onclick = () => (open && open.field === field ? open.close() : openPad(field, bar, btn));
  }

  function openPad(field, bar, btn) {
    if (open) open.close();
    const multi = field.tagName === "TEXTAREA";
    const panel = document.createElement("div");
    panel.className = "hw-panel";
    panel.innerHTML = `
      <div class="hw-stage">${GRID}<canvas aria-label="Handwriting pad: draw one Chinese character"></canvas></div>
      <div class="hw-side">
        <div class="hw-cands" role="listbox" aria-label="Suggestions"></div>
        <div class="hw-msg" aria-live="polite">Press and drag to draw one character.</div>
        <div class="hw-acts">
          <button type="button" class="btn small ghost" data-a="undo">Undo stroke</button>
          <button type="button" class="btn small ghost" data-a="clear">Clear</button>
          <button type="button" class="btn small ghost" data-a="back" aria-label="Delete last character">⌫</button>
          ${multi ? '<button type="button" class="btn small ghost" data-a="nl">New line</button>' : ""}
          <button type="button" class="btn small" data-a="done">Done</button>
        </div>
        <div class="hw-note">Recognition by Google handwriting (online)</div>
      </div>`;
    bar.insertAdjacentElement("afterend", panel);
    btn.setAttribute("aria-expanded", "true");
    btn.classList.add("on");

    const canvas = panel.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const cands = panel.querySelector(".hw-cands");
    const msg = (t) => { panel.querySelector(".hw-msg").textContent = t; };
    let strokes = [], cur = null, timer = 0, ctrl = null, seq = 0, size = 0;
    let caret = field.value.length;
    try { if (typeof field.selectionStart === "number") caret = field.selectionEnd; } catch (e) {}

    function fit() {
      size = Math.round(panel.querySelector(".hw-stage").getBoundingClientRect().width);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = size * dpr; canvas.height = size * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    }
    function redraw() {
      ctx.clearRect(0, 0, size, size);
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(5, size / 40);
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim() || "#14212c";
      for (const s of strokes.concat(cur ? [cur] : [])) {
        ctx.beginPath();
        ctx.moveTo(s[0][0], s[1][0]);
        if (s[0].length === 1) ctx.lineTo(s[0][0] + 0.1, s[1][0]);
        for (let i = 1; i < s[0].length; i++) ctx.lineTo(s[0][i], s[1][i]);
        ctx.stroke();
      }
    }
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = pt(e);
      cur = [[x], [y], [Date.now()]];
      clearTimeout(timer);
      redraw();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!cur) return;
      const [x, y] = pt(e), n = cur[0].length - 1;
      if (Math.abs(x - cur[0][n]) + Math.abs(y - cur[1][n]) < 1.5) return;
      cur[0].push(x); cur[1].push(y); cur[2].push(Date.now());
      redraw();
    });
    const end = () => {
      if (!cur) return;
      strokes.push(cur); cur = null;
      redraw();
      clearTimeout(timer);
      timer = setTimeout(recognize, 250);
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);

    async function recognize() {
      if (!strokes.length) { cands.innerHTML = ""; msg("Press and drag to draw one character."); return; }
      const my = ++seq;
      if (ctrl) ctrl.abort();
      ctrl = typeof AbortController === "function" ? new AbortController() : null;
      try {
        const res = await fetch(API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl ? ctrl.signal : undefined,
          body: JSON.stringify({ options: "enable_pre_space", requests: [{
            writing_guide: { writing_area_width: size, writing_area_height: size },
            ink: strokes.map((s) => [s[0].map(Math.round), s[1].map(Math.round), s[2].map((t) => t - strokes[0][2][0])]),
            language: "zh_CN" }] })
        });
        const data = await res.json();
        if (my !== seq) return;
        const list = data && data[0] === "SUCCESS" && data[1] && data[1][0] ? data[1][0][1] || [] : [];
        const hanzi = list.filter((c) => /[㐀-鿿豈-﫿]/.test(c)).slice(0, 8);
        cands.innerHTML = hanzi.map((c, i) =>
          `<button type="button" role="option" class="hw-cand zh${i === 0 ? " top" : ""}" data-c="${c}">${c}</button>`).join("");
        msg(hanzi.length ? "Tap the right character, or keep drawing." : "No match yet — keep drawing.");
      } catch (e) {
        if (e && e.name === "AbortError") return;
        if (my === seq) msg(navigator.onLine === false ? "Handwriting needs an internet connection." : "Couldn't reach the handwriting service. Try again.");
      }
    }

    function insert(text) {
      const v = field.value, at = Math.min(caret, v.length);
      field.value = v.slice(0, at) + text + v.slice(at);
      caret = at + text.length;
      try { field.setSelectionRange(caret, caret); } catch (e) {}
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    function reset() { seq++; if (ctrl) ctrl.abort(); clearTimeout(timer); strokes = []; cur = null; cands.innerHTML = ""; redraw(); }

    cands.addEventListener("click", (e) => {
      const b = e.target.closest("[data-c]");
      if (!b) return;
      insert(b.dataset.c);
      reset();
      msg(`Added ${b.dataset.c}. Draw the next character.`);
    });
    panel.querySelector(".hw-acts").addEventListener("click", (e) => {
      const a = e.target.closest("[data-a]");
      if (!a) return;
      const act = a.dataset.a;
      if (act === "undo") { strokes.pop(); redraw(); clearTimeout(timer); recognize(); }
      else if (act === "clear") { reset(); msg("Press and drag to draw one character."); }
      else if (act === "nl") insert("\n");
      else if (act === "back") {
        const at = Math.min(caret, field.value.length);
        if (at > 0) {
          const before = [...field.value.slice(0, at)];
          const removed = before.pop();
          field.value = before.join("") + field.value.slice(at);
          caret = at - removed.length;
          try { field.setSelectionRange(caret, caret); } catch (err) {}
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } else if (act === "done") close();
    });
    // Remember where the caret is if the user clicks into the field between characters.
    const track = () => { try { caret = field.selectionEnd; } catch (e) {} };
    field.addEventListener("keyup", track);
    field.addEventListener("click", track);
    const onResize = () => fit();
    window.addEventListener("resize", onResize);

    function close() {
      reset();
      window.removeEventListener("resize", onResize);
      field.removeEventListener("keyup", track);
      field.removeEventListener("click", track);
      panel.remove();
      btn.setAttribute("aria-expanded", "false");
      btn.classList.remove("on");
      if (open && open.panel === panel) open = null;
    }
    open = { field, panel, close };
    fit();
  }

  function scan(root) {
    (root.querySelectorAll ? root.querySelectorAll("[data-hw]") : []).forEach(attach);
  }
  function start() {
    scan(document);
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) {
        if (n.matches && n.matches("[data-hw]")) attach(n);
        scan(n);
      }
      // A pad whose field was re-rendered away closes itself.
      if (open && !document.body.contains(open.field)) open.close();
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  // Attach (if needed) and open the pad for a field straight away.
  function openFor(field) {
    attach(field);
    if (open && open.field === field) return;
    const bar = field.nextElementSibling;
    if (bar && bar.classList.contains("hw-bar")) openPad(field, bar, bar.firstElementChild);
  }
  window.HFHandwrite = { attach, open: openFor };
})();
