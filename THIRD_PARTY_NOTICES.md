# Third-party code

`vendor/systray-util` is systray-util 0.2.0 by Glzr Software Pte. Ltd., distributed under the MIT license.

Source: https://github.com/glzr-io/zebar/tree/main/crates/systray-util

The source is retained with its package metadata and README. The vendored Cargo manifest disables unused default image codecs to reduce the dependency set. DualDock uses only PNG encoding for tray icons. Local changes explicitly ignore a PostMessageW result, expose an icon-to-PNG helper, and restrict real-tray lookup to Explorer-owned windows to avoid forwarding to another dock's spy window. Lumabar source code and image assets are not included.

## Service icons

SpanDock uses the publishers' App Store artwork to identify the services represented by its widgets. The names and marks belong to their respective owners.

- [X](https://apps.apple.com/jp/app/id333903271), [YouTube](https://apps.apple.com/jp/app/id544007664), [Instagram](https://apps.apple.com/jp/app/id389801252), [TikTok](https://apps.apple.com/jp/app/id1235601864), [WhatsApp](https://apps.apple.com/jp/app/id310633997)
- [Netflix](https://apps.apple.com/jp/app/id363590051), [Prime Video](https://apps.apple.com/jp/app/id545519333), [Disney+](https://apps.apple.com/jp/app/id1446075923), [Hulu](https://apps.apple.com/jp/app/id549416492), [U-NEXT](https://apps.apple.com/jp/app/id882477693)

## Chromium media windows

The Windows and macOS media packages use Castlabs Electron for Content Security 45.5.0. The installed Chromium runtime includes the upstream license texts. The runtime obtains Google's Widevine content decryption module when needed.

- [Castlabs Electron for Content Security](https://github.com/castlabs/electron-releases)
- [Google Widevine](https://developers.google.com/widevine)
