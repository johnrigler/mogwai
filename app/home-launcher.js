(function (root) {
  "use strict";
  const DEFAULT = "https://johnrigler.github.io/";
  const KEY = "mogwai.home.v1";

  function httpsURL(value, base) {
    if (!value || value.length > 2048) throw Error("Enter an HTTPS home page.");
    const url = new URL(value.trim(), base);
    if (url.protocol !== "https:" || url.username || url.password)
      throw Error("Use an HTTPS address without credentials.");
    return url.href;
  }

  // Only fixed local palette names are returned, even for a user-supplied home page.
  function bannerTheme(name, href) {
    let host = "", path = "";
    try { const url = new URL(href); host = url.hostname; path = url.pathname; } catch {}
    const label = (String(name || "") + " " + path).toLowerCase();
    if (host === "orthoverse.land" || /\borthoverse\b/.test(label)) return "voxel";
    if (/\b(lantern|zork|game|dark star)\b/.test(label)) return "world";
    if (/\b(chisel|ledger|bitcoin|ethereum|wallet|crypto)\b/.test(label)) return "ledger";
    if (/\b(guard|security|identity)\b/.test(label)) return "security";
    if (/\b(daisy|archive|github|commons|repository|fileproxy)\b/.test(label)) return "archive";
    if (/\b(recorder|audio|video|media|music|recast)\b/.test(label)) return "media";
    if (/\b(image|studio|art|factory|design)\b/.test(label)) return "studio";
    if (/\b(ssh|termux|mail|proton|network|rigler)\b/.test(label)) return "network";
    return "default";
  }

  function isOwnHome(value, current) {
    try {
      const href = new URL(value);
      const normalized = url => url.pathname.replace(/\/index\.html$/i, "/").replace(/\/+$/, "") || "/";
      const path = normalized(href);
      if (href.origin === new URL(DEFAULT).origin && /^\/mogwai(?:\/app)?$/i.test(path))
        return true;
      if (!current) return false;
      const here = new URL(current);
      if (href.origin !== here.origin) return false;
      const home = normalized(here);
      return path === home || (home.endsWith("/app") && path === (home.slice(0, -4) || "/"));
    } catch { return false; }
  }


  // Exact built-in routes (not name matches) avoid hiding an unrelated custom
  // homepage's projects. The original Cue System lives under WebRTC now.
  function isBuiltInHomeLink(value, current) {
    try {
      const url = new URL(value);
      const path = url.pathname.replace(/\/index\.html$/i, "/").replace(/\/+$/, "") || "/";
      const canonical = url.origin === new URL(DEFAULT).origin;
      // Chisel owns ledger-specific Content Guard; retain the import exclusion below.
      // Chisel v1 remains accessible from the public GitHub home, not as a Mogwai app.
      if (canonical && path === "/chisel-v1" && !url.search && !url.hash) return true;
      if (canonical && !url.search && !url.hash && [
        "/chisel", "/chisel/content-guard.html", "/lantern", "/lantern/lantern.html",
        "/Peer-to-Peer-Cue-System", "/mogwai/app/recorder",
        "/mogwai/app/tools/image-factory", "/mogwai/app/tools/email",
        "/mogwai/app/tools/arcade", "/mogwai/app/tools/remote-services", "/mogwai/app/tools/media-notes"
      ].includes(path)) return true;
      if (url.origin === "https://orthoverse.land" && path === "/play" && !url.search && !url.hash) return true;
      if (current && !url.search && !url.hash) {
        const here = new URL(current);
        const base = new URL(".", here);
        if (url.origin === base.origin) {
          const root = base.pathname.replace(/\/+$/, "");
          if (["/recorder", "/tools/image-factory", "/tools/email", "/tools/remote-services", "/tools/arcade",
            "/tools/media-notes"].some(t => path === root + t)) return true;
        }
      }
      return false;
    } catch { return false; }
  }

  function links(html, base, document, current) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const marked = template.content.querySelector("[data-mogwai-apps]");
    const candidates = marked ? marked.querySelectorAll("a[href]") :
      [...template.content.querySelectorAll(".grid .card")].flatMap(card => {
        const link = card.querySelector("a[href]");
        return link ? [link] : [];
      });
    const seen = new Set();
    const result = [];
    for (const link of candidates) {
      try {
        const href = httpsURL(link.getAttribute("href"), base);
        if (isOwnHome(href, current) || seen.has(href)) continue;
        const name = (link.getAttribute("data-mogwai-app") ||
          (!marked && link.closest(".card")?.querySelector("h3")?.textContent) ||
          link.textContent).trim().replace(/\s+/g, " ").slice(0, 100);
        if (!name) continue;
        seen.add(href);
        result.push({href, name});
        if (result.length === 48) break;
      } catch {}
    }
    return result;
  }

  if (typeof module !== "undefined" && module.exports) module.exports = {httpsURL, isOwnHome, isBuiltInHomeLink, links, bannerTheme};
  if (!root.document) return;
  const $ = id => document.getElementById(id);
  let home = DEFAULT, controller;
  try { home = httpsURL(localStorage.getItem(KEY) || DEFAULT); } catch {}

  async function show() {
    controller?.abort();
    const request = controller = new AbortController();
    const timeout = setTimeout(() => request.abort(), 5000);
    $("launcher-url").value = home;
    $("launcher-source").href = home;
    $("launcher-source").textContent = new URL(home).hostname;
    $("home-projects").querySelectorAll("[data-home-project]").forEach(tile => tile.remove());
    $("launcher-status").textContent = "Loading projects…";
    try {
      const requestURL = new URL(home);
      requestURL.hash = "";
      const r = await fetch(requestURL.href, {credentials:"omit", referrerPolicy:"no-referrer",
        redirect:"error", signal:request.signal});
      if (!r.ok || !/text\/html/i.test(r.headers.get("content-type") || ""))
        throw Error("Home page unavailable");
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let html = "", bytes = 0;
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 524288) {
          await reader.cancel();
          throw Error("Home page too large");
        }
        html += decoder.decode(value, {stream:true});
      }
      html += decoder.decode();
      if (request !== controller) return;
      const rows = links(html, requestURL.href, document, root.location.href)
        .filter(row => !isBuiltInHomeLink(row.href, root.location.href));
      for (const row of rows) {
        const a = document.createElement("a");
        a.className = "tool-tile";
        a.dataset.homeProject = "true";
        a.dataset.bannerTheme = bannerTheme(row.name, row.href);
        const href = new URL(row.href);
        if (href.origin === new URL(DEFAULT).origin && /^\/chisel(?:\/(?:index\.html)?)?$/.test(href.pathname))
          href.searchParams.set("from", "mogwai");
        a.href = href.href;
        a.rel = "noreferrer";
        const isLantern = href.origin === new URL(DEFAULT).origin &&
          /^\/lantern(?:\/|\/(?:index|lantern|world)\.html)?$/i.test(href.pathname);
        if (isLantern) {
          a.classList.add("lantern-tile");
          const label = document.createElement("strong");
          label.textContent = "Lantern";
          const previews = document.createElement("span");
          previews.className = "lantern-game-previews";
          previews.setAttribute("aria-label","Lantern games");
          a.append(label,previews);
          root.MogwaiTargets?.renderLanternPreview?.(previews);
        } else {
          const label = document.createElement("strong");
          label.textContent = row.name;
          a.append(label);
        }
        $("home-projects").append(a);
      }
      $("launcher-status").textContent = rows.length ? "" :
        "No additional project links. Built-in apps are available above.";
    } catch {
      if (request === controller) $("launcher-status").textContent =
        "Can’t load additional project tiles. Built-in apps are still available above.";
    } finally {
      clearTimeout(timeout);
    }
  }

  $("launcher-settings").addEventListener("submit", event => {
    event.preventDefault();
    try {
      const next = httpsURL($("launcher-url").value);
      if (next === DEFAULT) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
      home = next;
      show();
    } catch (e) { $("launcher-status").textContent = e.message; }
  });
  $("launcher-reset").addEventListener("click", () => {
    try { localStorage.removeItem(KEY); }
    catch { $("launcher-status").textContent = "Could not clear the saved home."; return; }
    home = DEFAULT;
    show();
  });
  show();
})(typeof window !== "undefined" ? window : globalThis);
