(function (root) {
  "use strict";
  const views = new Set(["communication", "watch", "identity", "lantern-room"]);
  function sectionFor(hash) { const value = String(hash || "").slice(1); return views.has(value) ? value : value.startsWith("scene=") ? "watch" : "home"; }
  if (typeof module === "object" && module.exports) module.exports = {sectionFor};
  if (!root.document) return;
  const doc = root.document, main = doc.getElementById("mogwai-main");
  if (!main) return;
  const connection = doc.getElementById("cue-connection");
  const homeSlot = connection?.parentNode;
  let current;
  function render(focus = false) {
    // Old bookmarks must not leave an obsolete interstitial in Back history.
    if (root.location.hash === "#lantern") {
      const link = doc.getElementById("lantern-launch");
      if (link) { root.location.replace(link.href); return; }
    }
    const next = sectionFor(root.location.hash);
    if (current === next) return;
    current = next;
    // Move the controls, not the live session or its event handlers.
    const slot = current === "watch" ? doc.getElementById("watch-connection") : homeSlot;
    if (connection && slot && connection.parentNode !== slot) slot.append(connection);
    main.dataset.section = current;
    root.MogwaiLantern?.section(current);
    if (focus && (current !== "home" || ["", "#home"].includes(root.location.hash))) {
      root.scrollTo(0, 0);
      const heading = doc.getElementById(current === "home" ? "home-heading" : current)?.querySelector?.("h2") || doc.getElementById("home-heading");
      heading?.focus?.({preventScroll:true});
    }
  }
  function navigate(hash) {
    if (root.location.hash === hash) return;
    root.history.pushState({...root.history.state, mogwaiSectionBack:true}, "", hash);
    render(true);
  }
  root.MogwaiSections = Object.freeze({navigate});
  main.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const href = link.getAttribute("href");
    if (link.hasAttribute("data-section-back")) {
      event.preventDefault();
      if (root.history.state?.mogwaiSectionBack) root.history.back();
      else {root.history.replaceState(root.history.state, "", "#home");render(true);}
    } else if (href && views.has(href.slice(1)) && href.startsWith("#")) { event.preventDefault();navigate(href); }
  });
  root.addEventListener("hashchange", () => render(true));
  root.addEventListener("popstate", () => render(true));
  render();
})(globalThis);
