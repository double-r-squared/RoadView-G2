# Image rendering

How Road View fetches, caches, dithers, and tiles camera images before sending
them to the G2 SDK. For the SDK `updateImageRawData` call, formats, results, and
container rules, see `EVEN-HUB.md`.

## Fetch and cache (`src/api.ts`)

- WSDOT sends no CORS headers, so every request goes through a proxy: the Vite
  dev server's `/proxy` in development and
  `https://roadview-proxy.roadview.workers.dev/proxy` in production. Requests
  use `cache: 'no-store'` and a 20 s timeout; failures report `Request timed
  out` or `Network unavailable`.
- `fetchRoads` reads the bulk camera list, drops inactive entries and entries
  with no `ImageURL`, groups by `RoadName` (fallback `Other`), and sorts roads
  numerically with `localeCompare(..., 'en', { numeric: true })`. Empty titles
  become `Camera <id>`. HTTP 400/401 throws `AccessCodeError`; other non-OK
  responses report `WSDOT returned <status>`.
- Camera images are decoded with `createImageBitmap` into `Snapshot { image,
  fetchedAt }`. A picture `createImageBitmap` refuses is decoded again as an `<img>`; if that fails too it reports `Image could not be read`; non-OK image
  responses report `Image unavailable (<status>)`.
- Snapshots are cached in memory for **60 seconds** (`IMAGE_TTL_MS = 60_000`)
  with at most **24** entries (`MAX_CACHED_IMAGES = 24`); oldest entries are
  evicted from the `Map`. `cachedSnapshot(url)` returns a hit only while fresh.
- Concurrent requests for the same URL share one in-flight promise. `fresh`
  skips the cache lookup but still joins an in-flight request for that URL.
- Nothing image-related is persisted to local storage.

## Dithering and tiling (`src/hud/images.ts`)

`renderTiles(source, grid)` draws the source into one grid-sized canvas with a
black background, converts it to the display's 16 grey levels, masks 8 px
rounded corners, then cuts the grid row by row into separate PNG tiles. See
`EVEN-HUB.md` for the SDK image payload details.

- **Placement**: every picture fills its grid, cropped but never stretched. The
  preview is 2:1 and the expanded picture 1.6:1; WSDOT mostly sends 1.35:1 and
  1.6:1. The time is printed along the bottom, so a taller picture loses its
  top: in the preview about 33% at 1.35:1 and 20% at 1.6:1, expanded 16% and 0.
  Wider ones lose both sides equally; upright ones are cropped around the middle.
- **Grey conversion**: `grey = round(0.4 R + 0.5 G + 0.1 B)`.
- **Contrast**: find the 2nd and 98th percentiles; `range = max(32, p98 - p02)`;
  stretch to 0-255; mix `0.45 * grey + 0.55 * stretched`.
- **Ordered dithering**: 4x4 Bayer matrix, threshold `(value + 0.5) / 16 - 0.5`,
  `level = round((mixed + threshold * 17 * 0.6) / 17)`, clamped to 0-15, then
  multiplied by `GREY_STEP = 17` (16 levels).
- **Tiles**: the grid is split in row order. `blankTile(w, h)` is a cached fully
  transparent PNG used to clear old tiles.
- The preview is one image on purpose: tiles are sent one after another, which
  shows as tearing while scrolling. The expanded picture is larger than one
  image container allows (288x144), so it uses four.
- Tile grids used by the HUD:

| Screen | Grid | Tile size | Total size |
| --- | --- | --- | --- |
| Cameras preview, open camera | 1 image | 288x144 | 288x144 |
| Cameras preview, previous and next | 2 images | 288x66 | 288x66 each, from 45% brightness beside the open camera to black at the display's edge (`renderWheel()`) |
| Preview slider below 100% | 3 images | 72x36 and 72x20 at 25% | all three shrink together, centered |
| Cameras expanded | 2x2 | 192x120 | 384x240 |
| Cameras expanded, Full view slider at 65 to 95% | 2x2 | 120x75 to 176x110 | 240x150 to 352x220 |
| Cameras expanded, Full view slider at 25 to 60% | 1 image | 96x60 to 224x140 | the same |

## Adjustable look

`toDisplayGrey()` takes a `PictureLook` from the phone settings, in this order:
sharpness (against the 3x3 average), contrast (up to 50 the histogram stretch, above
that also steeper around the middle), brightness (gamma), then 16 levels with
ordered dithering, always on. A new look empties the buffer and
sends the open picture again.

## Buffer

After a picture is shown, the next three in the direction of scrolling and the
previous one are fetched and
converted to tiles, one at a time (`fillBuffer()` in `src/hud/hud.ts`). All five
are kept in both sizes, so expanding does not wait either. Moving to
a ready camera sends its picture at once, without the 250 ms settle delay or
blanking the old one. Ready tiles last as long as their snapshot (60 s).

The downloads for these run together. On the folder list, the first camera of the
highlighted folder and its two neighbors are made ready once scrolling stops for
400 ms (`preloadFolder()`), so opening it only has to send them. Sending goes one
picture at a time; the debug log shows how long each took (`[display] tile-0`).

The buffer lives on the phone because the glasses cannot hold hidden pictures:
`zOrderIndex` can only be set by create or rebuild, and a rebuild clears images.

## Refresh and clear behavior

- Changing to a camera that is not ready shows `Loading...` and keeps the old
  picture until the new one replaces it. Blanking it would send as many tiles over
  Bluetooth as the new picture needs. Loading waits for 250 ms without scrolling.
- Size after LZ4, averaged over 37 pictures: expanded 26.5 KB, preview 12.4 KB and
  3.3 KB for each of its strips. Without dithering the expanded one is 23.2 KB.
- Menu Refresh calls `fetchSnapshot(url, true)` and updates the shown snapshot
  time; the fresh snapshot replaces the cached entry.
- Errors clear the tiles, log `[hud] <title>: <message>`, and show the error in
  the `note` text.
- The list loading/error text sits over the picture area only while needed; the
  expanded view shows loading, refreshing, and errors in its text
  column.
