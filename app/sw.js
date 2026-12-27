"use strict";
const CACHE = "mogwai-app-0.4.277";
const SHELL = ["./", "index.html", "app.css", "lantern-zork.png", "menu.css", "menu.js", "core.js", "inbox.js", "share-auth.js", "../tools/recast/storage.js", "user-data.js", "targets.js", "home-launcher.js", "sections.js", "lantern-control.js", "watch-modules.js", "watch-module-example.json", "cue-viewer.js", "watch-scenes.js", "app.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "tools/arcade/", "tools/arcade/index.html", "tools/arcade/arcade.js", "tools/remote-services/", "tools/remote-services/index.html", "tools/remote-services/remote-services.js", "tools/email/", "tools/email/index.html", "tools/email/email.js", "tools/image-factory/", "tools/image-factory/index.html", "recorder/","recorder/index.html","recorder/camera-session.js","recorder/recorder-peer.js","tools/media-notes/", "tools/media-notes/index.html", "tools/media-notes/media-notes.js", "tools/media-notes/peer-link.js", "tools/media-notes/msie.js", "tools/media-notes/dialogue-core.js", "tools/media-notes/crypto-link-ui.js", "tools/media-notes/peer-identity-ui.js", "tools/media-notes/ssh-peer.js", "tools/media-notes/ssh-signaling.js", "tools/media-notes/ssh-peer-ui.js", "tools/media-notes/rendezvous.js", "tools/media-notes/rendezvous-ui.js", "tools/media-notes/pairing-core.js", "tools/media-notes/pairing.js", "tools/media-notes/pairing.css", "tools/media-notes/qrcode.min.js", "qr-scan.js", "qr-scan.css", "vendor/jsQR.js", "tools/media-notes/pair-debug.js","tools/media-notes/cue-test.js","tools/cue-receiver/","tools/cue-receiver/index.html","tools/cue-receiver/receiver.js"];
const scope = self.registration.scope;
const shellURLs = new Set(SHELL.map(path => new URL(path, scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new Request(new URL(path, scope), {cache: "reload"})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("mogwai-app-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && url.href === new URL("share", scope).href) {
    event.respondWith((async () => {
      try {
        const form = await event.request.formData();
        const share = {}, extra = [];
        for (const [name, value] of form.entries()) {
          if (["title", "text", "url", "share_url"].includes(name) && typeof value === "string" && !Object.hasOwn(share, name)) share[name] = value;
          else extra.push(typeof value === "string" ? {name, value} : {name, file: {name: value.name, type: value.type, size: value.size}});
        }
        // Preserve unhandled fields and unexpected file metadata for the receipt.
        // File bytes are neither opened nor copied into the redirect.
        if (extra.length) share.additional_fields = extra;
        if (new TextEncoder().encode(JSON.stringify(share)).byteLength > 70000) throw new Error("Shared text is too large");
        // The fragment stays in the browser, including during offline redirects.
        return Response.redirect(scope + "#share=" + encodeURIComponent(JSON.stringify(share)), 303);
      } catch (error) {
        return Response.redirect(scope + "#share-error=" + encodeURIComponent(error.message), 303);
      }
    })());
    return;
  }
  // Cache this app shell only. Chisel and other sites keep their own behavior.
  if (event.request.method !== "GET" || !shellURLs.has(url.origin + url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request);
      if (response.ok && !url.search) await cache.put(url.origin + url.pathname, response.clone());
      return response;
    } catch (error) {
      const saved = await cache.match(url.origin + url.pathname);
      if (saved) return saved;
      throw error;
    }
  })());
});
