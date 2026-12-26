# Even Hub SDK 0.0.16 reference

Reference for `@evenrealities/even_hub_sdk` `0.0.16`, based on
`node_modules/@evenrealities/even_hub_sdk/dist/index.d.ts` and that package's
`README.md`, plus project notes from `src/`, `worker/src/`, and the existing
docs.

Requirements: Even App `2.2.10` or later and Node.js `^20.0.0 || >=22.0.0`.
The SDK only works inside Even App's WebView. Outside it, native calls fail with
`Flutter handler not available`.

## Bridge lifecycle

- `EvenAppBridge` is a singleton. Use `waitForEvenAppBridge()` to wait until it
  is ready; `EvenAppBridge.getInstance()` returns the instance directly.
- The SDK calls the host through `window.flutter_inappwebview.callHandler` with
  handler `evenAppMessage`, and exposes `window._listenEvenAppMessage` for host
  pushes.
- `bridge.ready` reports readiness. `waitForEvenAppBridge()` checks for an
  existing ready instance, otherwise listens for `evenAppBridgeReady`; if an
  instance exists but is not ready yet, it retries after 100 ms.
- All `on*` listeners return an unsubscribe function. Call it when the listener
  is no longer needed.
- `callEvenApp(method, params?)` is the generic escape hatch. Method names are
  listed in `EvenAppMethod` (`getUserInfo`, `getGlassesInfo`, `setLocalStorage`,
  `getLocalStorage`, `getAppLocation`, `startAppLocationUpdates`,
  `stopAppLocationUpdates`, `pickImageFromAlbum`, `captureImageFromCamera`,
  `createStartUpPageContainer`, `rebuildPageContainer`, `updateImageRawData`,
  `textContainerUpgrade`, `audioControl`, `imuControl`,
  `shutDownPageContainer`).

```ts
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk';

const bridge = await waitForEvenAppBridge();
```

Road View boot (`src/main.ts`): waits up to 3 s for `flutter_inappwebview` in
`window`, then races `waitForEvenAppBridge()` against an 8 s timeout. With no
bridge it runs the phone UI only; with a bridge it creates the HUD and
subscribes to events and device status.

## App APIs

| Method | Returns |
| --- | --- |
| `getUserInfo()` | `Promise<UserInfo>` (`uid`, `name`, `avatar`, `country`) |
| `getDeviceInfo()` | `Promise<DeviceInfo \| null>` |
| `setLocalStorage(key, value)` | `Promise<boolean>` |
| `getLocalStorage(key)` | `Promise<string>` |
| `getAppLocation(options?)` | `Promise<AppLocation \| null>` |
| `startAppLocationUpdates(options?)` | `Promise<boolean>` |
| `stopAppLocationUpdates()` | `Promise<boolean>` |
| `pickImageFromAlbum()` | `Promise<AppImageAsset \| null>` (single select) |
| `captureImageFromCamera()` | `Promise<AppImageAsset \| null>` |

`AppImageAsset` contains `path`, `name`, `mimeType`, `size`, and `base64`.
`AppLocation` contains `latitude`, `longitude`, and optional `accuracy`,
`altitude`, `speed`, `heading`, `timestamp`. `AppLocationOptions` accepts
`accuracy`, `timeoutMs`, `distanceFilter`, and `intervalMs`. Continuous updates
need `startAppLocationUpdates()` plus an `onAppLocationChanged()` listener.

## Device status and launch source

- `DeviceInfo` has read-only `model` and `sn`, plus mutable `status`.
  `updateStatus(status)` updates in place only when `status.sn === this.sn`.
- `DeviceStatus` has `sn`, `connectType` (`DeviceConnectType`), and optional
  `isWearing`, `batteryLevel`, `isCharging`, `isInCase`.
- `onDeviceStatusChanged(callback)` subscribes to status pushes.
- `onLaunchSource(callback)` receives `'appMenu'` or `'glassesMenu'`. The host
  pushes it once after WebView loading completes, so register early. It is not
  part of `onEvenHubEvent`.

## Local storage

Values are strings. Encode structured data with `JSON.stringify` yourself.
`getLocalStorage` resolves to a string; treat an empty result as missing.

Road View storage (`src/store.ts`): uses bridge storage when a bridge exists,
browser `localStorage` with a `roadview.` key prefix when there is no bridge,
and in-memory storage in dev `?demo=1`.

- `accessCode`: the user's own WSDOT access code, used when Road View's is refused. A code WSDOT rejects is not saved; a
  network failure keeps the attempted code.
- `favorites`: JSON array of favorite `cameraID` numbers, in display order.
  Damaged data is ignored and non-integer/duplicate IDs are dropped.
- `theme`: `'light'`, `'dark'`, or `'system'`.
- Search `query` and `results` are shared in memory between phone and glasses;
  they are not persisted.
- Camera metadata and images are memory-only; images are never written to
  storage.

## Glasses page lifecycle

1. Call `createStartUpPageContainer(container)` before any other glasses UI
   operation. It creates the startup page and returns
   `StartUpPageCreateResult`: `success = 0`, `invalid = 1`, `oversize = 2`,
   `outOfMemory = 3`.
2. Call it once per glasses session. If a page reload causes it to return
   `invalid` (`1`), treat the page as already initialized and fall through to
   `rebuildPageContainer(container)` (this is what `src/hud/display.ts` does).
3. Use `rebuildPageContainer(container)` for every later page change. It has
   the same container structure and returns `Promise<boolean>`.
4. For image containers, call `updateImageRawData` only after create/rebuild
   succeeds. An image container is only a placeholder until then.
5. `shutDownPageContainer(exitMode?)`: `0` exits immediately; `1` shows the
   foreground interaction layer and lets the user decide. Road View's
   Folders-screen exit confirmation uses `1`.

Page validation runs client-side before the native call. `zOrderIndex` rules
are documented below; violating them makes create return `invalid` and rebuild
return `false`. Invalid `menuObject` payloads and `textColor` values outside
`0..4` are also rejected before calling the host.

Coordinate origin is the top-left corner: X increases to the right, Y downward.
Canvas size is `576 x 288`.

## Containers and limits

| Constraint | Value |
| --- | --- |
| `containerTotalNum` | `1..12` |
| `textObject` count | max `8` |
| `imageObject` count | max `4` |
| Event capture | exactly one container with `isEventCapture: 1` |
| List `itemCount` | `1..20`; `itemName` max 64 chars each |
| `containerName` | max 16 chars |
| Text `content` | max 1000 chars at create, max 2000 in upgrade |
| Text brightness `textColor` | `0..4` (default when omitted: `4`) |
| Image container `width` / `height` | `20..288` / `20..144` |
| `menuObject.menuItems` | max `10`; `itemID` non-zero unique uint32; `itemName` max 32 UTF-8 bytes |
| `zOrderIndex` | omit on every container of a page, or set a unique value on all of them; larger is closer to the front |

When any container on a page sets `zOrderIndex`, every list, text, and image
container on that page must set a unique value. Road View sets `zOrderIndex =
containerID - 1` on every container, with images first, then text, then the
invisible full-screen capture text box. All UI calls go through `Display` in
`src/hud/display.ts`; see `UI.md` for the queue rules.

Container classes:

- `ListContainerProperty`: `xPosition`, `yPosition`, `width`, `height`,
  `borderWidth`, `borderColor`, `borderRadius`, `paddingLength`, `containerID`,
  `containerName`, `itemContainer`, `isEventCapture`, `zOrderIndex`.
- `ListItemContainerProperty`: `itemCount`, `itemWidth` (`0` = auto fill),
  `isItemSelectBorderEn`, `itemName`.
- `TextContainerProperty`: same layout fields as list, plus `content`,
  `textColor`, `zOrderIndex`.
- `ImageContainerProperty`: `xPosition`, `yPosition`, `width`, `height`,
  `containerID`, `containerName`, `zOrderIndex`. It has no `isEventCapture`
  field; use a text or list container behind it for input.
- Container JSON parsers accept camelCase and protobuf-style keys such as
  `Container_ID` and `List_Object`.

Road View uses contiguous IDs `1..N` plus the capture box, with `zOrderIndex =
id - 1` on every container. Image boxes come first, then text, then capture.
See `UI.md` for per-screen container tables and `IMAGE-RENDERING.md` for
picture sizes.

## Text updates

Create text containers with `TextContainerProperty.content`. Update them in
place with `textContainerUpgrade`:

```ts
new TextContainerUpgrade({
  containerID: 1,
  containerName: 'text-1',
  contentOffset: 0,
  contentLength: text.length,
  content: text,
  // textColor is optional: 0..4. Omit to keep current brightness.
})
```

`textColor` behavior: omitting it on create/rebuild uses the device default `4`;
omitting it on upgrade keeps the container's current brightness. Values outside
`0..4` are rejected by the SDK before the host call. Road View creates text
boxes with `textColor: 4` and updates nav, preview, clock, header, note, and
side text in place through `textContainerUpgrade` without rebuilding the page.

## Image updates

`updateImageRawData(data)` takes `containerID`, `containerName`, and
`imageData`. `imageData` accepts `number[]`, a base64 string, `Uint8Array`, or
`ArrayBuffer`; the SDK serializes `Uint8Array`/`ArrayBuffer` to `number[]` and
recommends `number[]`. Results are `ImageRawDataUpdateResult` string values:
`success`, `imageException`, `imageSizeInvalid`, `imageToGray4Failed`, and
`sendFailed` (host numeric codes are normalized).

Project gotchas:

- Encode camera images as PNG file bytes from
  `canvas.toBlob('image/png') -> arrayBuffer -> Array.from(Uint8Array)` and send
  that `number[]`. The SDK LZ4-compresses image raw data internally since
  `0.0.12`; do not pre-pack or pre-convert to grayscale.
- Raw RGBA arrays, data URL strings (`data:image/png;base64,...`), and
  pre-packed grayscale/base64 payloads fail or overflow the bridge.
- Never send image updates concurrently; await each call before starting the
  next. Road View's `Display` queue serializes every host call.
- Send the image only after create/rebuild succeeds, and check the returned
  result rather than assuming success. Road View waits 100 ms after page
  success before sending images and checks `ImageRawDataUpdateResult.isSuccess`.

See `IMAGE-RENDERING.md` for the fetch, cache, placement, and dithering
pipeline.

## Events

`onEvenHubEvent(callback)` delivers an `EvenHubEvent` with optional
`listEvent` (`List_ItemEvent`), `textEvent` (`Text_ItemEvent`), `sysEvent`
(`Sys_ItemEvent`), `audioEvent` (`AudioEvent`), `menuItemClickEvent`
(`MenuItemClickEvent`), and raw `jsonData`.

`OsEventTypeList`:

| Value | Name | Delivery |
| --- | --- | --- |
| 0 | `CLICK_EVENT` | `sysEvent` |
| 1 | `SCROLL_TOP_EVENT` | `textEvent` |
| 2 | `SCROLL_BOTTOM_EVENT` | `textEvent` |
| 3 | `DOUBLE_CLICK_EVENT` | `sysEvent` |
| 4 | `FOREGROUND_ENTER_EVENT` | system lifecycle |
| 5 | `FOREGROUND_EXIT_EVENT` | system lifecycle |
| 6 | `ABNORMAL_EXIT_EVENT` | system lifecycle |
| 7 | `SYSTEM_EXIT_EVENT` | system lifecycle |
| 8 | `IMU_DATA_REPORT` | `sysEvent` with `imuData` |
| 9 | `LONG_PRESS_EVENT` | `sysEvent` |
| 10 | `LONG_PRESS_RELEASE_EVENT` | `sysEvent` |

Important parsing details:

- `CLICK_EVENT = 0` is falsy, so the SDK omits it from serialized JSON and a
  single click can arrive as `sysEvent = {}`. Treat a missing `eventType` as
  `0`/`CLICK_EVENT`; check `event.jsonData` as a fallback.
- Scroll events arrive in `textEvent`; clicks/double-clicks arrive in `sysEvent`;
  list selections arrive in `listEvent`.
- `DOUBLE_CLICK_EVENT = 3` may not always fire from the G2 ring. Road View uses
  it as its only back/double-click input; it does not infer a double-click from
  two clicks (a guessed double would fire a click first). Road View's current
  screens use text menus, not list containers.
- Road View input (`src/hud/input.ts`) handles `menuItemClickEvent` plus
  `textEvent`/`sysEvent`: missing `eventType` is `CLICK_EVENT`, double-click is
  back, scroll top/bottom are up/down, `LONG_PRESS_EVENT` is hold,
  `LONG_PRESS_RELEASE_EVENT` is release, foreground exit is background, and
  foreground enter redraws the current screen. Other event types, such as IMU
  reports, are ignored. Hold starts voice search and
  release finishes it, except on an expanded camera, where hold is for the widget.
- IMU reports arrive as `sysEvent` with `eventType = IMU_DATA_REPORT` and
  `imuData: { x, y, z }`. Road View ignores `IMU_DATA_REPORT` if it appears in
  either event.
- Long-press events preserve `eventSource` (`EventSourceType`):
  `TOUCH_EVENT_FORM_DUMMY_NULL = 0`, `TOUCH_EVENT_FROM_GLASSES_R = 1`,
  `TOUCH_EVENT_FROM_RING = 2`, `TOUCH_EVENT_FROM_GLASSES_L = 3`.
- `List_ItemEvent` carries `containerID`, `containerName`,
  `currentSelectItemName`, `currentSelectItemIndex`, and `eventType`.
  `Text_ItemEvent` carries `containerID`, `containerName`, `eventType`.
  `Sys_ItemEvent` carries `eventType`, `eventSource`, `imuData`,
  `systemExitReasonCode`.

Audio and IMU control:

- `audioControl(isOpen, source?)`: default source is `AudioInputSource.Glasses`
  (`'glasses'`); the other value is `AudioInputSource.Phone` (`'phone'`). Create
  the startup page before enabling the glasses microphone. Audio arrives in
  `event.audioEvent` with `audioPcm: Uint8Array`, `source`, `direction`
  (signed int16 or `null`), and `speakerRole` (`self`, `other`, `unknown`).
  Road View's `GlassesVoice` enables `AudioInputSource.Glasses` only while
  searching, collects 16 kHz 16-bit mono PCM, and wraps it as WAV for
  transcription; `app.json` declares the `g2-microphone` permission.
- `imuControl(isOpen, reportFrq?)`: `reportFrq` must be an `ImuReportPace`
  value `P100..P1000` (wire codes `100..1000`, step `100`); default is `P100`.
  While enabled, `sysEvent` pushes with `imuData` (`IMU_Report_Data`: `x`, `y`,
  `z`) continue until `imuControl(false)`.

## Contextual menu (`menuObject`)

Attach `menuObject: MenuContainerProperty` to `createStartUpPageContainer` or
`rebuildPageContainer`:

```ts
{
  menuObject: new MenuContainerProperty({
    menuItems: [
      new MenuItemProperty({ itemName: 'Pause', itemID: 1 }),
      new MenuItemProperty({ itemName: 'Resume', itemID: 2 }),
    ],
  }),
}
```

- Up to 10 top-level items. Each `itemID` must be a non-zero unique uint32 and
  each `itemName` at most 32 UTF-8 bytes. The SDK validates these before
  calling native.
- Selecting an item emits `event.menuItemClickEvent` with `itemID`.
- On `rebuildPageContainer`, passing `menuObject` replaces the menu. Omitting
  `menuObject` clears the custom menu and restores default registration.
- Road View passes `menuObject` on every page with three items: id `4` `Search`,
  id `1` `Refresh`, and id `3` `Favorites`
  (`src/hud/hud.ts`).

## Manifest and packaging

- Road View's `app.json` declares `package_id: "com.natealmanza.roadview"`,
  `edition: "202601"`, `name: "Road View"`, `version: "1.7.0"`,
  `min_app_version: "2.2.10"`, `min_sdk_version: "0.0.16"`,
  `entrypoint: "index.html"`, `supported_languages: ["en"]`, and three
  permissions: `location`, used only when the user turns it on, and `network`, with whitelist entries for the camera proxy
  (`https://roadview-proxy.roadview.workers.dev` and `/*`) and the speech Worker
  (`https://roadview-voice.roadview.workers.dev` and `/*`), and `g2-microphone`.
- All external camera and API requests go through the proxy. Allowed upstream
  hosts live in `worker/src/hosts.ts` (`ALLOWED_HOSTS`): `cwwp2.dot.ca.gov`, `atmsqf.iowadot.gov`, `cctv.travelmidwest.com`,
  `www.lakecountypassage.com`, `www.trimarc.org`, `servicev5.nmroads.com`, `ss.nmroads.com`, three ArcGIS camera layers, `wsdot.wa.gov`,
  `www.wsdot.wa.gov`, `images.wsdot.wa.gov`, `cam.pangbornairport.com`,
  `w28webcam.blob.core.windows.net`, `flyykm.com`, `assets2.webcam.io`,
  `www.nps.gov`, `sunmountainlodge.com`, `www.seattle.gov`, `tripcheck.com`,
  `www.tripcheck.com`, and `home.lewiscounty.com`. `parseAllowedTarget` accepts
  only `http`/`https` targets with no explicit port or credentials; the Worker
  manually follows up to 3 redirects and rechecks each hop against the list.
  Adding a camera host requires updating `worker/src/hosts.ts` and redeploying
  the Worker.
- `src/api.ts` builds the proxy URL as `/proxy?url=` in dev and
  `https://roadview-proxy.roadview.workers.dev/proxy?url=` in production.
  `vite.config.ts` runs the Worker's own handler at `/proxy` in the dev server,
  so dev and production share the same host allowlist and CORS behavior.
- The same Worker answers the Dashboard widget at `/widget`; see `WIDGET.md`.
- In dev, `vite.config.ts` also serves `POST /transcribe` by running
  `tools/transcribe.py` locally (needs `python3` with `faster-whisper`,
  `base.en`, CPU). Release builds post to the separate `worker/voice` Worker
  (`https://roadview-voice.roadview.workers.dev/transcribe`, Workers AI
  `@cf/openai/whisper-large-v3-turbo`). Dev `?say=<text>` with a
  bridge returns canned speech after 2.5 s without recording or network.
- `npm run dev` starts Vite on `0.0.0.0:5173` with `strictPort: true`; `npm run
  qr` builds a QR URL from the machine's Tailscale IPv4 address.
- `npm run build` runs `vite build --mode evenhub` (target `es2022`) and emits a
  single-file bundle to `dist/` via `vite-plugin-singlefile`.
- Release flow: bump `version` in `app.json`, run `npx evenhub login`, then
  `npm run package` (`npm run check && npm test && npm run build && evenhub pack
  app.json dist --sdk-ver 0.0.16 -o road-view.ehpk`), `npm run upload`
  (`evenhub upload road-view.ehpk`), and
  `npx evenhub promote <version> --to beta`. Public release happens in the Even
  Hub portal.
- `evenhub pack` stamps the SDK's `minAppVersion` from npm into the packaged
  manifest without changing `app.json`; a higher value in `app.json` is kept,
  a lower one is raised to the floor. `--sdk-ver 0.0.16` pins this release's
  SDK floor; `--enforce-manual-version` keeps the file's value as written.
