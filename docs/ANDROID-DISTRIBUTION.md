# Mogwai Android distribution

The [GitHub Pages app](https://johnrigler.github.io/mogwai/app/) stays the canonical install and update source for the web app. It is already installable in Chrome and declares a text and URL share target. The experimental native SSH APK is distributed directly through the [Mogwai app download](https://johnrigler.github.io/mogwai/app/android/Mogwai-SSH-Pilot.apk), staged from versioned, verified APK files in `native-ssh/downloads/` by the normal Pages deployment. There is no confirmed store listing. The local Termux controller is optional and is not the store app or its update service.

## Native package and persistent signing

The tested 0.1 hostname pilot is preserved. Native Mogwai 0.2.0
(`org.rigler.mogwai`) installs alongside it and provides a fixed read-only
inbox capability plus hostname. The [native setup](../native-ssh/README.md)
uses an operator-selected existing keystore and pins its public certificate.
CI refuses to publish a new unsigned or differently signed APK.
The separate Android package does not yet implement the browser share target,
and local enrollment and live inbox verification are still needed.

- Try a small [Trusted Web Activity generated with Bubblewrap](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start/) pointing at the existing Pages app. Keep one web implementation, not another copy of the JavaScript.
- Keep the long-lived native package ID and owner-controlled certificate stable. Do not commit signing secrets. Test signing, release signing and any Google Play signing arrangement must be understood before expecting one channel to update another.
- Publish the real signing-certificate association at `https://johnrigler.github.io/.well-known/assetlinks.json` once package identity and certificate are known. This is the account Pages root, not under `/mogwai/app/`. Do not deploy an example fingerprint.
- A future full native wrapper passes only when Home opens full-screen from the package, Android’s share sheet sends plain text and a link to Mogwai, Chisel opens and returns via its header arrow, and an update keeps drafts/settings within the same install. Verify the native [share-target integration](https://developer.chrome.com/docs/android/trusted-web-activity/web-share-target) on an Android device; test the Chromebook too where supported. Test offline startup and failure recovery. Never move localhost data or browser credentials into the wrapper automatically.

## Distribution after the pilot

1. **Direct:** Publish a signed APK with version, source revision and verification instructions via the Mogwai Pages build and versioned repository files. Users can install it directly or follow releases with [Obtainium](https://github.com/ImranR98/Obtainium). Keep the browser install available without an APK.
2. **Google Play:** Start with an internal test Android App Bundle, not a public listing. Review the developer account's [testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465), current [target API policy](https://support.google.com/googleplay/android-developer/answer/16561298), and accurately describe Chisel handoffs in the [financial features declaration](https://support.google.com/googleplay/android-developer/answer/13849271). Check the app's actual data flows before completing Data safety. Store upload and public rollout are separate decisions.
3. **F-Droid:** Assess the [main repository inclusion policy](https://f-droid.org/docs/Inclusion_Policy/) before submission. A visible source repository does not establish the reuse license for the Android package, web app and assets. There is a license file under `site/`, but its coverage of the intended distributable and all dependencies has not been verified. Confirm ownership, compatible licensing, dependency sources and buildability from a tagged release. Ask maintainers whether the hosted wrapper fits before counting on acceptance. A separate F-Droid-compatible repository is an option if appropriate, not the same as a main-repository listing.

No store registration, upload, listing or charge is implied by this plan.
