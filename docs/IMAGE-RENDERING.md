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
  fetchedAt }`. Decode failures report `Image could not be read`; non-OK image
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

- **Placement (4:3)**: all display grids are 4:3. If the source aspect ratio is
  within the 0.85-1.18 mismatch band (`(sw/sh)/(dw/dh)`), the image is scaled to
  cover and cropped slightly; otherwise it is scaled to fit and letterboxed on
  black. It is never stretched.
- **Grey conversion**: `grey = round(0.4 R + 0.5 G + 0.1 B)`.
- **Contrast**: find the 2nd and 98th percentiles; `range = max(32, p98 - p02)`;
  stretch to 0-255; mix `0.45 * grey + 0.55 * stretched`.
- **Ordered dithering**: 4x4 Bayer matrix, threshold `(value + 0.5) / 16 - 0.5`,
  `level = round((mixed + threshold * 17 * 0.6) / 17)`, clamped to 0-15, then
  multiplied by `GREY_STEP = 17` (16 levels).
- **Tiles**: the grid is split in row order. `blankTile(w, h)` is a cached fully
  transparent PNG used to clear old tiles.
- Tile grids used by the HUD:

| Screen | Grid | Tile size | Total size |
| --- | --- | --- | --- |
| Cameras preview | 1 col x 2 rows | 288x108 | 288x216 |
| Cameras expanded | 2x2 | 192x144 | 384x288 |

## Refresh and clear behavior

- Changing camera clears the old tiles immediately with `blankTile` so the
  previous camera never sits under a new title, then waits 400 ms of scroll
  settling before loading.
- Menu Refresh calls `fetchSnapshot(url, true)` and updates the shown snapshot
  time; the fresh snapshot replaces the cached entry.
- Errors clear the tiles, log `[hud] <title>: <message>`, and show the error in
  the `note` (Cameras list) or `side` text (expanded view).
- The list loading/error text sits over the picture area only while needed; the
  expanded view shows loading, refreshing, snapshot time, and errors in its text
  column.
