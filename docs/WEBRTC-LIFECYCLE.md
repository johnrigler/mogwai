# WebRTC screen lifecycle and native continuation

Mogwai's browser/PWA mode and the Android native SSH pilot (which opens the web app with ACTION_VIEW) do not own a native background WebRTC engine. A hidden/frozen page may stop running JavaScript, and Android may restrict network access while asleep. A screen wake lock is optional and only works while visible; it does not keep a manually locked device online.

The live browser view preserves explicit Connect intent across visibility changes, does not mark stale readings as LIVE, and attempts bounded fresh authenticated reconnection when visible and online. The server keeps an existing authenticated channel for a bounded 120-second grace since its last valid ACK, sends no more than four outstanding readings, and continues periodically when ACKs return. Actual transport closure or Stop still ends it. Bounded legacy heartbeat remains unchanged. Neither grace nor retries establish uninterrupted transport across an Android OS suspension.

## Native acceptance (roadmap #16, phase 4)
- A user-started and visibly stoppable native WebRTC service should own the channel independently of the web Activity. Use the appropriate Android foreground-service type, notification, user-controlled power settings and narrowly scoped awake behavior; never silently bypass OS battery policy or assume a foreground service guarantees network access in Doze.
- Reuse the MSIE proof and short-lived signaling contract; a new native operational identity must be explicitly enrolled. Never export an existing browser private key or wallet key to a server.
- Verify physical device lock for at least 15 minutes, outgoing and incoming heartbeat sequence and actual remote timestamps, device idle/reconnect behavior, service stop/notification, app process death, and no lasting battery lock after Stop. Distinguish continuous transport from reconnect after OS suspension. Keep web mode independent.

References: [Android Doze and App Standby](https://developer.android.com/training/monitoring-device-state/doze-standby), [Chrome Page Lifecycle](https://developer.chrome.com/docs/web-platform/page-lifecycle-api), [Screen Wake Lock](https://developer.chrome.com/docs/capabilities/web-apis/wake-lock).
