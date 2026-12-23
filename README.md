# Road View

A WebView app for the **Even Realities G2** glasses that shows live WSDOT
highway cameras. The glasses HUD browses folders, cameras, an expanded camera
view, and voice search; the phone UI manages the access code, settings,
favorites, previews, and text search.

## Screenshots

| Glasses | Phone |
| --- | --- |
| ![Folders on glasses](./screenshots/glasses-roads.png) | ![Roads on phone](./screenshots/phone-roads.png) |
| ![Cameras on glasses](./screenshots/glasses-cameras.png) | ![Camera on phone](./screenshots/phone-camera.png) |
| ![Expanded camera on glasses](./screenshots/glasses-expanded.png) | ![Settings on phone](./screenshots/phone-settings.png) |
| ![Favorites folder on glasses](./screenshots/glasses-favorites.png) | |

## Quick start

Requires Node.js. For real glasses, get a free WSDOT access code at
[wsdot.wa.gov/traffic/api](https://wsdot.wa.gov/traffic/api/).

```bash
npm install
npm run dev
```

In another terminal, open the simulator with sample data (no access code):
`npm run sim:demo`.

`npm run sim:demo` loads `/?demo=1`, which uses sample roads/cameras and live
WSDOT snapshot images, and keeps storage in memory. To open dev mode on real
glasses with `npm run dev` still running, run `npm run qr` (uses your Tailscale
IP) and scan the code in the Even app.

## Phone UI

- **Roads**: theme button (light/dark/system), Settings gear, Add access code,
  Load/Refresh cameras, Favorites row, road list, and (once cameras load) a
  search bar filtering roads and cameras (up to 50 camera rows plus a "more"
  count; query shared with glasses).
- **Road or Favorites list**: tap a camera row to expand its 4:3 preview and
  **Show on glasses** button; tap the heart to favorite; refresh the image.
- **Settings**: save/remove the WSDOT access code, connect glasses and see
  battery, and open the debug log.

## Glasses screens and controls

The host menu has four items: **Search** (id 4, development only for now), **Refresh** (id 1), **Roads**
(id 2), and **Favorites** (id 3). Refresh is the only refresh control. Scroll
changes selection or camera; click opens or expands; double-click goes back.
Holding from any other screen starts voice search; releasing finishes it.

| Screen | Shows | Controls |
| --- | --- | --- |
| Folders | Left list: Favorites, then every road. Right preview of the selected folder and a clock. | Scroll selects a folder (wraps). Click opens Cameras for that folder; an empty Favorites folder does not open. Double-click exits with host confirmation. Refresh reloads the road list. |
| Cameras | Left camera list under its folder name; right a wheel of live pictures: the open camera at 288x144 with conditions beside it, and dimmed slices of the previous and next cameras above and below. Road reports and full alerts are in the expanded view. | Scroll changes camera (wraps; 400 ms settle before loading). Click enters the preview (the border moves to it) and a second click expands the camera. Double-click goes back one step. Once entered, scrolling moves through the text and then on to the next camera. Refresh refetches the image. |
| Cameras (expanded) | The same camera at 384x240 in four 192x120 tiles, under a `road · name` header; traffic, weather, pass reports and alerts on the right. | Scroll changes camera (wraps; 400 ms settle). Click or double-click collapses back to the camera list. Refresh refetches the image. |
| Search | Centered hint ("Say a road or a place, like \"I-90\" or \"Snoqualmie\""), bordered panel with state text, and footer with an animated rule. | Started from menu Search (tap to finish) or hold from any screen (release to finish). 6 s limit finishes automatically. Double-click cancels to Folders. Failed allows click or hold to try again. |

Favorites is a folder like any other at the top of Folders. Double-click/back comes only from the host `DOUBLE_CLICK_EVENT`.

## Voice search and speech-to-text

Search states: listening (`Listening...`, `listeningRule`, `[Tap to search]`
or `[Release to search]`), working (`Searching...`, `workingRule`, `[Double-tap
to cancel]`), and failed (error, static `RULE`, `[Tap to try again]`). Rules
animate every 100 ms from Autumn G2: the listening band grows and shrinks in
the center; the working wave crosses left to right. Results open as a camera
list in the `Search` folder.

`spokenQuery()` cleans speech — strips filler words, fixes `eye` -> `I`,
`u s` -> `US`, `s r` -> `SR`, converts spoken numbers (`five twenty` -> `520`,
`four oh five` -> `405`), corrects misheard names by edit distance, and falls
back to the longest useful single word — then passes it to `searchCameras()`.
Matching normalizes road forms like `I-90`/`Interstate 90` and requires every
query word to prefix a road/title word (whole-word matches rank first; mileposts
excluded). The phone search bar uses `searchCameras()` and `searchRoads()` directly.

Development runs `tools/transcribe.py` locally through Vite `/transcribe`
(`python3` with `faster-whisper`, `base.en`, CPU); `?say=I-90` in dev returns
canned speech after 2.5 s without a microphone or network. Release builds post
to the separate `worker/voice` Worker, which is not deployed yet, so voice
search is turned off in release builds. See `docs/ROADMAP.md`.

## npm scripts

| Script | Does |
| --- | --- |
| `npm run dev` | Start Vite dev server on `0.0.0.0:5173`, with Worker `/proxy` and local `/transcribe`. |
| `npm run sim` | Run the Even Hub simulator against `http://localhost:5173`. |
| `npm run sim:demo` | Run the simulator against `http://localhost:5173/?demo=1` (sample data, no access code). |
| `npm run qr` | Print a sideload QR code for `http://<tailscale-ip>:5173`. |
| `npm run check` | Type-check with `tsc --noEmit`. |
| `npm test` | Run Vitest tests. |
| `npm run build` | Build the single-file Even Hub bundle to `dist/`. |
| `npm run package` | Run check, tests, build, and pack `road-view.ehpk` with SDK 0.0.16. |
| `npm run upload` | Upload `road-view.ehpk` to Even Hub. |

## Release

Bump `version` in `app.json`, then from the repo root:

```bash
npx evenhub login
npm run package
npm run upload -- -m "What changed"
npx evenhub promote <version> --to beta
```

Public release happens in the Even Hub portal.

## Docs

- [docs/README.md](./docs/README.md) — documentation index
- [docs/UI.md](./docs/UI.md) — shared design, glasses containers, search, display queue
- [docs/EVEN-HUB.md](./docs/EVEN-HUB.md) — SDK 0.0.16 reference and packaging
- [docs/IMAGE-RENDERING.md](./docs/IMAGE-RENDERING.md) — image pipeline, tiling, cache
- [docs/ROADMAP.md](./docs/ROADMAP.md) — open work
