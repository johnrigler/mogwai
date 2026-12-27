(function () {
  "use strict";
  const header = document.querySelector(".mogwai-menu");
  if (!header) return;
  const actions = header.querySelector(".header-actions");
  const home = !!actions.querySelector("#update-app");
  const tools = actions.querySelector("#tools");
  if (!home) {
    const link = actions.querySelector("a");
    const update = document.createElement("a");
    update.className = "mobile-action";
    update.href = new URL("?update=1", link.href);
    update.target = "_blank";
    update.rel = "noopener";
    update.textContent = "Update on Home ↗";
    actions.insertBefore(update, link);
    if (!actions.querySelector("[data-mogwai-qr]")) {
      const scan = document.createElement("button");
      scan.className = "mobile-action";
      scan.type = "button";
      scan.setAttribute("data-mogwai-qr", "");
      scan.textContent = "Scan code";
      actions.prepend(scan);
    }
  }
  const phone = matchMedia("(max-width: 760px), (pointer: coarse) and (max-height: 600px)");
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "menu-toggle";
  toggle.innerHTML = '<span>Mogwai <small>v0.4.271</small></span><span>Menu</span>';
  actions.id = "menu-actions";
  toggle.setAttribute("aria-controls", actions.id);
  header.prepend(toggle);

  const targets = window.MogwaiTargets;
  if (targets?.watchPing) {
    const ping = document.createElement("button");
    ping.type = "button";
    ping.className = "network-ping";
    const host = document.createElement("span");
    const result = document.createElement("span");
    result.setAttribute("role", "status");
    const action = document.createElement("span");
    action.textContent = "Ping";
    ping.append(host, result, action);
    header.insertBefore(ping, actions);
    ping.addEventListener("click", targets.ping);
    targets.watchPing(({base, message, ok, ms, at}) => {
      const name = base ? new URL(base).host : "FileProxy";
      const text = ok ? ms + " ms" : message.startsWith("Not verified") ? "Unverified" : message;
      host.textContent = name;
      result.textContent = text;
      ping.dataset.state = ok ? "ok" : message === "Checking…" ? "pending" : "failed";
      const time = at ? " · Checked " + new Date(at).toLocaleTimeString() : "";
      ping.title = name + " · FileProxy · " + text + time + " · Tap to check";
      ping.setAttribute("aria-label", ping.title);
    });
  }

  function show(open) {
    if (toggle.getAttribute("aria-expanded") === String(open)) return;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) header.removeAttribute("data-initial");
    if (!open && tools) tools.open = false;
  }
  function reset() {
    header.toggleAttribute("data-mobile", phone.matches);
    const section = ["#communication", "#watch", "#identity", "#lantern"].includes(window.location?.hash);
    const initial = phone.matches && home && !section && scrollY === 0;
    header.toggleAttribute("data-initial", initial);
    show(initial);
  }
  reset();
  phone.addEventListener("change", reset);
  window.addEventListener("pageshow", reset);
  window.addEventListener("hashchange", reset);
  window.addEventListener("scroll", () => {
    if (header.hasAttribute("data-initial") && scrollY > 64 &&
        !header.contains(document.activeElement)) show(false);
  }, {passive: true});

  // Capture only the header gesture, never a scroll or swipe in the page.
  let start, dragged = false;
  toggle.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    dragged = false;
    start = {x: event.clientX, y: event.clientY};
    toggle.setPointerCapture(event.pointerId);
  });
  toggle.addEventListener("pointercancel", () => { start = null; });
  toggle.addEventListener("pointerup", event => {
    if (!start || !event.isPrimary) return;
    const dx = Math.abs(event.clientX - start.x), dy = event.clientY - start.y;
    start = null;
    dragged = Math.max(dx, Math.abs(dy)) >= 24;
    if (dragged && Math.abs(dy) > dx) show(dy > 0);
  });
  toggle.addEventListener("click", event => {
    if (!event.detail || !dragged) show(toggle.getAttribute("aria-expanded") !== "true");
  });
  document.addEventListener("pointerdown", event => {
    if (phone.matches && !header.contains(event.target)) show(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !phone.matches || toggle.getAttribute("aria-expanded") !== "true") return;
    show(false);
    toggle.focus({preventScroll: true});
  });
  actions.addEventListener("click", event => {
    if (!phone.matches) return;
    if (event.target.closest("a, #pair-mode")) show(false);
    if (event.target.closest("#install")) {
      show(false);
      document.getElementById("install-help").scrollIntoView({block: "start"});
    }
  });
})();
