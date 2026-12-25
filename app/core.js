(function (root) {
  "use strict";
  const MAX_OP_RETURN_BYTES = 80;
  function opReturnBytes(value) {
    if (typeof value !== "string" || !value.trim()) throw new Error("OP_RETURN needs text or a link.");
    const bytes = new TextEncoder().encode(value).byteLength;
    if (bytes > MAX_OP_RETURN_BYTES) throw new Error("OP_RETURN is " + bytes + " bytes; the limit is " + MAX_OP_RETURN_BYTES + " UTF-8 bytes. Shorten the content or use a compact link. The original receipt is unchanged.");
    return bytes;
  }
  function seconds(value) {
    if (/^\d+s?$/.test(value)) return String(Number(value.replace(/s$/, "")));
    const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    return match && value ? String(Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)) : "";
  }
  function link(value) {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an HTTP or HTTPS link without embedded credentials.");
    const host = url.hostname.toLowerCase(), parts = url.pathname.split("/").filter(Boolean);
    let id = "";
    if (host === "youtu.be" || host === "www.youtu.be") id = parts[0] || "";
    else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com", "youtube-nocookie.com"].includes(host)) {
      if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
      else if (["shorts", "live", "embed", "v"].includes(parts[0])) id = parts[1] || "";
    }
    const youtube = /^[A-Za-z0-9_-]{11}$/.test(id);
    if (!youtube) return {url: url.href, youtube: false};
    const short = new URL("https://youtu.be/" + id);
    const time = seconds(url.searchParams.get("t") || url.searchParams.get("start") || "");
    if (time && Number.isSafeInteger(Number(time)) && Number(time) > 0) short.searchParams.set("t", time);
    return {url: short.href, youtube: true};
  }
  // Bada's configured URL forwarding uses an encoded share_url query or
  // fragment; Android's regular share receiver sends a JSON #share envelope.
  // Preserve unknown/duplicate fields instead of silently discarding them.
  function locationShare(search, hash) {
    const query = new URLSearchParams(search), fragment = new URLSearchParams(hash.slice(1));
    const send = query.get("mode") === "send" || fragment.get("mode") === "send";
    const names = ["title", "text", "url", "share_url"];
    // Some manually configured send links contain a literal (not encoded)
    // nested URL. In this unambiguous leading position its query and fragment
    // belong to that URL, not to Mogwai controls. Bada itself encodes the URL.
    const literal = /^\?(?:mode=send&)?share_url=(https?:\/\/[\s\S]+)$/i.exec(search) ||
      (send && /^\?mode=send&(https?:\/\/[\s\S]+)$/i.exec(search));
    if (literal) return {raw: JSON.stringify({share_url: literal[1] + hash}), hashConsumed: true};
    const literalHash = /^#(?:mode=send&)?share_url=(https?:\/\/[\s\S]+)$/i.exec(hash) ||
      (send && /^#(https?:\/\/[\s\S]+)$/i.exec(hash));
    if (literalHash) return {raw: JSON.stringify({share_url: literalHash[1]}), hashConsumed: true};
    if (fragment.has("share")) return {raw: fragment.get("share")};
    const entries = [...query, ...fragment];
    if (!entries.some(([name]) => names.includes(name)) &&
        !(send && entries.some(([name]) => !["mode", "review", "draft", "share-error"].includes(name)))) return null;
    const fields = {}, extra = [];
    for (const [params, isFragment] of [[query, false], [fragment, true]]) {
      for (const [name, value] of params) {
        if ((name === "mode" && value === "send") || (isFragment && ["review", "draft", "share-error"].includes(name))) continue;
        if (names.includes(name) && !Object.hasOwn(fields, name)) fields[name] = value;
        else extra.push({name, value});
      }
    }
    if (extra.length) fields.additional_fields = extra;
    // Invalid percent/UTF-8 escapes are normalized by URLSearchParams.
    // Keep the original encoded location privately whenever decoding was lossy.
    try { decodeURIComponent(search); } catch { fields.raw_query = search; }
    try { decodeURIComponent(hash); } catch { fields.raw_fragment = hash; }
    return {raw: JSON.stringify(fields)};
  }
  function fromShare(share) {
    const candidates = [];
    for (const key of ["url", "share_url", "text", "title"]) {
      if (typeof share[key] !== "string") continue;
      if (["url", "share_url"].includes(key) && /^https?:\/\/[^\s<>"\x27`]+$/i.test(share[key].trim())) {
        try { candidates.push(link(share[key].trim())); continue; } catch {}
      }
      for (const match of share[key].matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
        try { candidates.push(link(match[0].replace(/[.,;!?)\]}]+$/, ""))); } catch {}
      }
    }
    // Some older receivers supplied a complete inbox receipt as the shared
    // payload. Read its nested URL for presentation only; never rewrite it.
    if (!candidates.length && share.fields && typeof share.fields === "object" && !Array.isArray(share.fields)) {
      for (const name of ["share_url", "url"]) {
        const value = share.fields[name];
        if (typeof value !== "string" || !/^https?:\/\/[^\s<>"\x27`]+$/i.test(value.trim())) continue;
        try { candidates.push(link(value.trim())); } catch {}
      }
    }
    const chosen = candidates.find(item => item.youtube) || candidates[0];
    if (!chosen) throw new Error("No supported web link found.");
    return chosen;
  }
  function describe(share) {
    const unknown = reason => ({kind: "unknown", content: "", label: "Not recognized", reason});
    if (!share || typeof share !== "object" || Array.isArray(share)) return unknown("Mogwai expected shared text or a web link. The received data is shown below.");
    try {
      const chosen = fromShare(share);
      return {kind: chosen.youtube ? "youtube" : "link", content: chosen.url, label: chosen.youtube ? "YouTube video" : "Web link", reason: ""};
    } catch {}
    if (["url", "share_url"].some(key => typeof share[key] === "string" && share[key].trim())) return unknown("The shared URL is not a supported HTTP or HTTPS link. The original fields are shown below.");
    for (const key of ["text", "title"]) {
      if (typeof share[key] === "string" && share[key].trim()) return {kind: "text", content: share[key], label: "Plain text", reason: ""};
    }
    return unknown("Mogwai does not know what to open from these fields. Here is what it received.");
  }
  // Only explicitly designated Chisel records or exact Chisel Portal links
  // auto-forward. A YouTube link is ordinary Mogwai media, not a ledger request.
  function explicitChisel(share, endpoint) {
    if (!share || typeof share !== "object") return null;
    const candidates = [share, share.text].map(value => {
      try { return typeof value === "string" ? JSON.parse(value) : value; } catch { return null; }
    });
    for (const record of candidates) {
      if (record?.schema !== "chisel-shared-record-v1" || typeof record.opReturnText !== "string") continue;
      try { opReturnBytes(record.opReturnText); return {kind:"chisel-record", content:record.opReturnText, label:"Chisel record", record}; } catch {}
    }
    if (typeof share.text === "string") {
      const directed = /^#chisel[ \t]+([\s\S]+)$/i.exec(share.text);
      if (directed) {
        try { opReturnBytes(directed[1]); return {kind:"chisel-record",content:directed[1],label:"Explicit #chisel note"}; } catch {}
      }
    }
    for (const value of [share.url,share.share_url,share.text,share.title]) {
      if (typeof value !== "string") continue;
      // Do not extract a Chisel link from unrelated prose or automatically open
      // arbitrary URLs with wallet actions, credentials or supplied raw-data URLs.
      try {
        const url = new URL(value.trim()), known = new URL("https://johnrigler.github.io/chisel/");
        let selected=known;try{selected=new URL(endpoint);}catch{}
        const same = base => url.origin === base.origin && url.pathname.replace(/index\.html$/, "").replace(/\/$/, "") === base.pathname.replace(/index\.html$/, "").replace(/\/$/, "");
        if (url.username || url.password || !["https:","http:"].includes(url.protocol) || ![known,selected].some(same)) continue;
        const q = url.searchParams, txid = q.get("txid") || "";
        if (q.get("mode") !== "portal" || !/^(?:0x)?[0-9a-f]{64}$/i.test(txid)) continue;
        const allowed = ["mode","coin","txid","block","year","chainId"];
        const target = new URL(url.origin + url.pathname);
        for (const key of allowed) if (q.has(key)) target.searchParams.set(key,q.get(key));
        // Preserve Chisel's exact archive source only when it is a canonical
        // John Rigler annual path for the stated year/block/txid. Never trust
        // arbitrary supplied data URLs.
        try {
          const raw=new URL(q.get("data")), parts=raw.pathname.split("/").filter(Boolean), year=q.get("year"), block=q.get("block") || "";
          const coin=q.get("coin") === "btc" ? "bitcoin" : q.get("coin");
          const ledgers=["bitcoin","bsv","mvc","litecoin","digibyte","dogecoin","ravencoin","xec","evm"];
          const offset=coin==="evm"?1:0, chain=q.get("chainId")||"";
          if(raw.origin==="https://raw.githubusercontent.com" && !raw.username && !raw.password && !raw.search && !raw.hash &&
             parts.length===7+offset && parts[0]==="johnrigler" && /^20(?:19|2[0-7])$/.test(year||"") && parts[1]==="chisel_"+year &&
             /^(?:main|[0-9a-f]{40})$/i.test(parts[2]) && ledgers.includes(coin) && parts[3]===coin &&
             (!offset || (/^\d+$/.test(chain)&&parts[4]===chain)) && /^\d+$/.test(block) &&
             parts[4+offset]===String(Math.floor(Number(block)/1000)) && parts[5+offset]===block &&
             [txid.replace(/^0x/i,"")+".tx",txid.replace(/^0x/i,"")+".json"].includes(parts[6+offset])) target.searchParams.set("data",raw.href);
        } catch {}
        return {kind:"chisel-link",content:value,label:"Chisel portal record",href:target.href};
      } catch {}
    }
    return null;
  }
  function defaultAction(description) {
    return description && ["chisel-record","chisel-link"].includes(description.kind) ? "chisel" : null;
  }
  function chiselURL(endpoint, value, record = null) {
    opReturnBytes(value);
    // Prefer Chisel-owned, browser-native handoff when the small shared module is online.
    // Keep the local implementation as an offline fallback for the installed receiver.
    if (root.CHISEL_SHARE_DRIVER && typeof root.CHISEL_SHARE_DRIVER.sendToChisel === "function") {
      return root.CHISEL_SHARE_DRIVER.sendToChisel(endpoint, value, record);
    }
    const url = new URL(endpoint);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an HTTP or HTTPS Chisel address without embedded credentials.");
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.set("opreturn", value);
    fragment.delete("record");
    if (record) {
      const json = JSON.stringify(record);
      if (new TextEncoder().encode(json).length > 65536) throw new Error("The rich record exceeds Chisel’s 65,536-byte preview limit.");
      fragment.set("record", json);
    }
    url.hash = fragment.toString();
    url.searchParams.set("mode", "send");
    return url.href;
  }
  function portalPreview(description, mediaCards = []) {
    const content = description.content;
    const bytes = new TextEncoder().encode(content);
    const urls = ["youtube", "link"].includes(description.kind) ? [content] : [];
    if (description.kind === "youtube" && !mediaCards.length) {
      const parsed = new URL(content), videoId = parsed.pathname.slice(1), start = parsed.searchParams.get("t");
      const url = "https://www.youtube.com/watch?v=" + videoId + (start ? "&t=" + start + "s" : "");
      mediaCards = [{kind: "youtube", url, sourceUrl: content, title: url, text: content, videoId, thumbnailUrl: "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg"}];
    }
    return {
      stage: "transaction draft — not broadcast or saved",
      ledger: {opReturnText: content, opReturnHex: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""), bytes: bytes.length},
      portal: {txid: null, coin: null, summary: {opReturnText: content, opReturnUrls: urls, primaryUrl: urls[0] || "", mediaCards}}
    };
  }
  function integrityData(content, metadata, mediaCards = []) {
    // Retrieval times and cache flags change on a fresh lookup; compare the actual display data.
    const fields = ["videoId", "title", "authorName", "authorUrl", "thumbnailUrl", "provider", "metadataSource"];
    return {format: "mogwai-youtube-check-v1", opReturnText: content,
      metadata: Object.fromEntries(fields.map(key => [key, metadata[key] || ""])),
      mediaCards: mediaCards.map(card => Object.fromEntries(Object.entries(card).filter(([key]) => key !== "fetchedAt")))};
  }
  function sharedRecord(description, metadata = {}, mediaCards = []) {
    const summary = portalPreview(description, mediaCards).portal.summary;
    if (typeof metadata.title === "string" && metadata.title) summary.title = metadata.title;
    return {schema: "chisel-shared-record-v1", opReturnText: description.content, summary, metadata};
  }
  root.MogwaiShare = Object.freeze({locationShare, fromShare, describe, explicitChisel, defaultAction, link, chiselURL, portalPreview, integrityData, sharedRecord, opReturnBytes, MAX_OP_RETURN_BYTES});
})(typeof window === "object" ? window : globalThis);
