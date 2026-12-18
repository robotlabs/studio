// COPY of apps/create/public/pagestate.js: apps/home/public is published alone (robotlabs.github.io/studio) and cannot load create's.
// Page state that survives a reload and travels in the address bar (Roberto, 26 Nov 2026: "tutto deve essere deeplinked,
// se memorizzo videos, se vado in detailed etc., non è che ogni volta che refresho ricomincio daccapo; vale per tutto:
// create, project files, library").
//
//   const st = PageState("project-files", { kind: PageState.ctl("kind"), beat: [() => BEAT, (v) => (BEAT = v), ""] });
//   st.restore();   // before the first draw: the URL ?name= wins, else the value saved last time, else the page default
//   st.save();      // after every change (e.g. at the end of render()): localStorage + the URL (only non-default values;
//                   // the page's other parameters and the #hash are kept)
// A field is [get, set, default]. PageState.ctl(id, def) turns a <select>, text <input> or checkbox into one; a <select>
// whose options arrive later keeps the wanted value in data-want (the page applies it once the options exist).
(function () {
  function PageState(key, fields) {
    const stored = () => { try { return JSON.parse(localStorage.getItem("pagestate:" + key) || "{}"); } catch { return {}; } };
    return {
      restore() {
        const qs = new URLSearchParams(location.search), st = stored();
        for (const [name, [, set]] of Object.entries(fields)) {
          const v = qs.has(name) ? qs.get(name) : Object.prototype.hasOwnProperty.call(st, name) ? st[name] : null;
          if (v != null) set(String(v));
        }
      },
      save() {
        const p = new URLSearchParams(location.search), now = {};
        for (const [name, [get, , def = ""]] of Object.entries(fields)) {
          const v = String(get() ?? "");
          now[name] = v;
          if (v === String(def)) p.delete(name); else p.set(name, v);
        }
        try { localStorage.setItem("pagestate:" + key, JSON.stringify(now)); } catch {}
        const s = p.toString(), want = location.pathname + (s ? "?" + s : "") + location.hash;
        if (want !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", want);
      },
    };
  }
  PageState.ctl = (id, def = "") => {
    const e = document.getElementById(id);
    if (e.type === "checkbox") return [() => (e.checked ? "1" : ""), (v) => { e.checked = v === "1"; }, def];
    return [() => e.value, (v) => {
      e.value = v;
      if (e.tagName === "SELECT" && e.value !== v) e.dataset.want = v; // options not there yet
    }, def];
  };
  // Keep the scroll position across a reload of the same page (sessionStorage); call the returned function once the
  // content is drawn.
  PageState.keepScroll = (key) => {
    const k = "pagestate:" + key + ":y";
    addEventListener("pagehide", () => { try { sessionStorage.setItem(k, String(Math.round(scrollY))); } catch {} });
    let done = false;
    return () => {
      if (done) return; done = true;
      try { const y = +sessionStorage.getItem(k); sessionStorage.removeItem(k); if (y > 0) requestAnimationFrame(() => scrollTo(0, y)); } catch {}
    };
  };
  window.PageState = PageState;
})();
