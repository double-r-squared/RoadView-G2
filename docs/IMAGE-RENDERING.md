# Image rendering

How Road View fetches, caches, and dithers camera images before sending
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

## Dithering and sizes (`src/hud/images.ts`)

`renderPicture()` draws the source into a canvas with a black background, converts
it to the display's 16 grey levels and masks 8 px rounded corners. See
`EVEN-HUB.md` for the SDK image payload details.

- **Placement**: every picture fills its size, cropped but never stretched. The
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
- **Rule for the preview**: an image holds one, two or three whole pictures, never a
  part of one. Images are sent one after another, so a picture split over several
  would show as tearing.
- The expanded picture is the exception. An image can be at most 288x144, so a larger
  picture is a mosaic (`tilesOf()`, `renderTiles()`): one image up to 60% of the Full
  view slider, two up to 75%, four above that. The parts arrive one by one.
- Sizes used by the HUD, at 100% of their sliders:

| Screen | Size |
| --- | --- |
| Preview, open camera | 288x144 |
| Preview, previous and next | 288x66 each, dimmed to 45% beside the open camera and fading to black (`renderWheel()`) |
| Expanded | 384x240, as four of 192x120 |

- The Preview slider (25 to 100%) shrinks all three, the Carousel slider (15 to
  100%) sets how much of the neighbors shows, as far as there is room, and the Full
  view slider (25 to 100%) shrinks the expanded picture.
- `previewSize()` joins what fits in 144 px of height, gaps included: all three in
  one image, else the open and next camera in one and the previous in another, else
  three images. `joinWheel()` draws them; a neighbor that is not ready stays black
  until it is. At 65% / 20% or 70% / 15% (Preview / Carousel) all three fit in one.

## Adjustable look

`toDisplayGrey()` takes a `PictureLook` from the phone settings, in this order:
sharpness (against the 3x3 average), contrast (up to 50 the histogram stretch, above
that also steeper around the middle), brightness (gamma), then 16 levels with
ordered dithering, always on. Its `fade` only changes the previous and next
camera (`edgeBrightness()`): 0 is even, 50 a straight line to black, 100 mostly black. A new look empties the buffer and
sends the open picture again.

## Buffer

After a picture is shown, the next three in the direction of scrolling and the
previous one are fetched and
converted, one at a time (`fillBuffer()` in `src/hud/hud.ts`). All five
are kept in both sizes, so expanding does not wait either. Moving to
a ready camera sends its picture at once, without the 250 ms settle delay or
blanking the old one. Ready pictures last as long as their snapshot (60 s).

The downloads for these run together. On the folder list, the first camera of the
highlighted folder and its two neighbors are made ready once scrolling stops for
400 ms (`preloadFolder()`), so opening it only has to send them. Sending goes one
picture at a time; the debug log shows how long each took (`[display] picture`).

The buffer lives on the phone because the glasses cannot hold hidden pictures:
`zOrderIndex` can only be set by create or rebuild, and a rebuild clears images.

## Refresh and clear behavior

- Changing to a camera that is not ready shows `Loading...` and keeps the old
  picture until the new one replaces it. Blanking it would send as much over
  Bluetooth as the new picture needs. Loading waits for 250 ms without scrolling.
- Size after LZ4, averaged over 37 pictures: preview 12.4 KB and 3.3 KB
  for each of its strips. Dithering adds about 12%.
- Menu Refresh calls `fetchSnapshot(url, true)` and updates the shown snapshot
  time; the fresh snapshot replaces the cached entry.
- Errors clear the picture, log `[hud] <title>: <message>`, and show the error in
  the `note` text.
- The list loading/error text sits over the picture area only while needed; the
  expanded view shows loading, refreshing, and errors in its text
  column.
