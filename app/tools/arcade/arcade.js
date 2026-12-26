(function () {
  "use strict";
  const refresh = document.getElementById("refresh");
  const status = document.getElementById("feed");
  const map = document.getElementById("map");
  const table = document.querySelector("table");
  const body = table.querySelector("tbody");
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString() : "—";

  function render(data) {
    const updated = new Date(data.updated * 1000);
    if (!Number.isSafeInteger(data.updated) || data.updated <= 0 || !Number.isFinite(updated.valueOf()) ||
        !Array.isArray(data.chains) || data.chains.length > 200) throw Error("Invalid snapshot");
    const rows = data.chains.map(chain => {
      if (typeof chain.chain !== "string" || !chain.chain.trim() || chain.chain.length > 80)
        throw Error("Invalid chain");
      const tr = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = chain.chain;
      if (Number.isSafeInteger(chain.inscriptions) && chain.inscriptions >= 0) {
        const detail = document.createElement("small");
        detail.textContent = count(chain.inscriptions) + " inscriptions";
        name.append(detail);
      }
      tr.append(name);
      tr.insertCell().textContent = count(chain.height);
      tr.insertCell().textContent = count(chain.arcades);
      return tr;
    });
    body.replaceChildren(...rows);
    table.hidden = !rows.length;
    return count(data.arcades_online) + " nodes online · " + rows.length + " chains · " + updated.toLocaleString();
  }

  let snapshot = "";
  async function load() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    status.textContent = "Loading ARCADE’s network snapshot…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("https://arcade-nodes.com/live/stats.json", {
        credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
        redirect: "error", signal: controller.signal
      });
      if (!response.ok) throw Error("Feed unavailable");
      snapshot = render(await response.json());
      map.hidden = true;
      map.removeAttribute("src");
      status.textContent = snapshot;
    } catch {
      if (snapshot) {
        status.textContent = "Refresh failed. Last snapshot: " + snapshot;
      } else if (navigator.onLine === false) {
        status.textContent = "Offline. Reconnect and refresh to see the network.";
      } else {
        // The site's own map can read its feed even if a cross-origin fetch fails.
        status.textContent = "";
        map.hidden = false;
        map.src = "https://arcade-nodes.com/network.html#@arcade_v1";
      }
    } finally {
      clearTimeout(timeout);
      refresh.disabled = false;
    }
  }
  refresh.addEventListener("click", load);
  load();
})();
