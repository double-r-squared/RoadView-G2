# UI

## Shared design with Autumn G2

Road View uses the same visual language as Autumn G2 (`src/style.css`):
warm near-black surfaces for dark mode, Inter at regular weight, 6 px corners,
one yellow action color, and pixel icons from even-toolkit under MIT.

- Font: Inter variable via `@fontsource-variable/inter`; body is 15 px / 1.25
  regular with `-0.01em` letter spacing. Headings are 17 px regular; dim text is
  13 px.
- Icons: bundled SVGs in `src/assets/icons/`, from even-toolkit under the MIT
  license (`src/assets/icons/LICENSE-even-toolkit.txt`, Copyright 2026
  fabioglimb). Examples: `guide-search.svg` (search), `status-glasses.svg`,
  `status-fav.svg`, `status-unfav.svg`, `menu-gear.svg`, `guide-back.svg`,
  `edit-restore.svg` (refresh), `edit-cross.svg` (remove), and the
  chevron/brightness icons.
- Controls: buttons are 40 px minimum height, corner radius 6 px; icon buttons
  are 44x44; list rows are at least 52 px. The search field is 48 px high with
  6 px corners, a 20 px search icon, an `--input` background, and a 2 px yellow
  focus outline (text color in light theme). The theme switch cycles
  `light` -> `dark` -> `system`; `system` removes `data-theme` and follows
  `prefers-color-scheme`.
- Opening a road shows `RoadMap` (`src/map/road-map.ts`): the chosen state's land, with
  the sea, large lakes, the Columbia and everything outside the state in the page's
  background color; state highways, the road itself, and its cameras snapped onto it. A road
  that fits stays still. One that is too long or crowded (`frame()` in
  `src/map/geometry.ts`) is shown at 12 px per mile, can be dragged, and gets an
  overview. A tap picks the nearest camera within 44 px. The data is
  one file for each state in `src/map`, rebuilt by `tools/map-data.py`.
  `setMap()` in `src/map/geometry.ts` picks one; the store calls it.
- **My location** (off by default) uses `LocationWatcher` (`src/location.ts`) while a
  road map or Settings is open. It is never saved, logged or sent, and nothing is
  drawn outside the state. In development `?at=47.6,-122.3` stands in for it.
- **Picture on glasses** changes `PictureLook` (contrast, brightness, sharpness and
  edge fade) and how much of the carousel shows. The preview draws what the glasses
  get; they are updated when a slider is released. **Sizing** has the Preview and
  Full view sizes. Each card has its own Reset, and an info button that shows or
  hides its explanation (`explainedTitle()`).
- The road page is as tall as the screen; only the road list or search results
  scroll (`.scroll`), so search, Refresh and Favorites stay in view.
- Phone layout: centered column max 560 px, sticky `.page-header` with back
  button, title, and optional count, cards and `.split` rows with label on the
  left and control on the right, and a 4:3 expanded image frame per camera row.
  On the Roads root, when cameras are loaded, the search bar sits above the
  content; typing filters roads and cameras and only the content below the
  field re-renders so the keyboard stays open.
- Glasses layout: 576x288 canvas. Folders and the camera list split into a
  menu/nav column on the left and preview/content on the right; the camera list
  shows its folder name above the rows and only the picture on the right. The expanded camera puts the
  image on the left and a text column on the right. Search is a centered panel
  with a footer. Images sit below text.

### Colors (`src/style.css`)

| Token | Dark | Light |
| --- | --- | --- |
| `--bg` | `#0c0a07` | `#eee` |
| `--surface` | `#161310` | `#fff` |
| `--surface-light` | `#201c17` | `#f6f6f6` |
| `--surface-lighter` | `#2c2620` | `#e4e4e4` |
| `--text` | `#f0ebe3` | `#232323` |
| `--dim` | `#8a7f72` | `#6b6b6b` |
| `--border` | `#28221a` | `#e4e4e4` |
| `--accent` | `#fff` | `#232323` |
| `--on-accent` | `#0c0a07` | `#fff` |
| `--yellow` | `#fef991` | `#fef991` |
| `--positive` | `#26a69a` | `#4bb956` |
| `--negative` | `#ef5350` | `#d9342b` |
| `--input` | `rgb(255 255 255 / 8%)` | `rgb(35 35 35 / 8%)` |

`prefers-reduced-motion` disables transitions.

## Glasses HUD layout

Navigation is **Folders** (Favorites first, then every road) -> **Cameras**
(list with a live preview) -> the same camera **expanded** (384x240 picture with
a text column on the right). Favorites is a folder like any other; an empty
Favorites folder does not open. While a favorite is expanded that list is kept as
it was (`keptFavorites`), so a removed camera stays open and can be saved again;
it leaves the list on the way back. **Search** opens from the menu or by holding;
its results open as a Cameras list in the `Search` folder.

- Canvas is `576 x 288`, origin top-left.
- Borders use `borderColor` 4 (scale 0-15), dimmer than headings.
- Menu/nav columns are text boxes filled by `navText()` in `src/hud/text.ts`:
  `> ` marks the selected row, up/down arrows show when there is more in that direction,
  each in place of one row (10 rows for folders, 9 for cameras), and labels are truncated by pixel width using `@evenrealities/pretext`.
- `shortTitle()` strips the `"I-5 at MP 163.7: "` prefix from WSDOT titles when
  a road is already shown.
- Every page sends `menuObject` with items **Search** (id 4), **Refresh** (id
  1), and **Favorites** (id 3).
- `src/hud/display.ts` adds an invisible full-screen capture text container last
  (576x288, `isEventCapture: 1`), and assigns every container a unique
  `zOrderIndex` in this order: images, text, capture. Images therefore draw
  below text and the capture box.

### Folders

| Name | Type | x,y,w,h | Purpose |
| --- | --- | --- | --- |
| `nav` | text (border) | 0,0,150,288 | Favorites + road list, `>` selection, scrolling arrows. |
| `preview` | text | 154,0,422,250 | Selected folder's name and number of cameras, or loading/error/empty text. |
| `map` | image | 221,74,288,144 | The selected road, centered, with a dot per camera (`src/hud/route-map.ts`); cameras within 11 px share one. Favorites and groups that are not a road show their cameras in the state's outline. Replaced in place while scrolling; empty when the folder is. |
| `clock` | text | 476,248,100,40 | Current time, updated every 5 s. |

The **Nearby roads** switch in the phone settings (on) adds the other roads, dimmed,
around the selected one. Off shows the road alone, which is less to send. Black areas
compress to almost nothing.

### Cameras (list)

Favorites, every road folder, and Search results use this same camera list.

| Name | Type | x,y,w,h | Purpose |
| --- | --- | --- | --- |
| `header` | text | 18,0,132,31 | Folder name, or with the Camera name setting `<road> · <camera name>` across the display. Brightness 4, lined up with the names in the list (`LABEL_X`). |
| `nav` | text | 0,31,150,257 | Camera list, `>` selection, scrolling arrows. Brightness 2, with the border. |
| `note` | text | 157,72,288,60 | Loading or error text; empty once the picture is shown. |
| `side` | text | 447,72,127,216 | Short facts beside the picture, one per line: temperature, traffic per direction, sky, wind, number of alerts. |
| `picture` | image | 157,72,288,144 | The open camera, never split. When they fit in 144 px of height, the neighbors share this image; see `IMAGE-RENDERING.md`. |
| `above` | image | 157,0,288,66 | Lower end of the previous camera's picture, dimmed, fading to black at the display's edge. |
| `below` | image | 157,222,288,66 | Upper end of the next camera's picture, fading the same way. |
| `icon` | image | 0,6,20,20 | Group icon, 18 px, in the free space left of the group name. Only with the Group icons setting. |

Three switches in the phone settings change this screen right away
(`GlassesOptions` in `src/types.ts`, saved as `glassesOptions`):

- **Carousel** (on): `above` and `below`. Off leaves only the open camera, in the
  same place.
- **Camera name in title** (off): names the selected camera beside the folder; in
  Favorites and Search its road comes first. The carousel then starts below the
  title, with neighbors of at most 50 px instead of 66.
- **Group icons** (off): `icon`, for favorites, search, highways, ferries and
  airports (`src/hud/group-icon.ts`). Never shown in the folder list.

### Cameras (expanded)

| Name | Type | x,y,w,h | Purpose |
| --- | --- | --- | --- |
| `star` | text | 544,2,32,29 | `★` for a favorite, otherwise `☆`. |
| `header` | text | 2,2,542,29 | `<road> · <camera name>` in line with the picture's left edge. Says `Refreshing...` during a refresh. |
| `picture`, `picture2`-`picture4` | image | 0,36,384,240 together | The picture as a mosaic of four 192x120 images, or fewer when the Full view setting is lower. |
| `note` | text | 0,36,384,60 | Loading or error text; empty once the picture is shown. No time: WSDOT prints it on the picture. |
| `info` | text | 388,30,188,258 | All conditions: one field per line, starting with the temperature, then each alert after a blank line, with `ALERT:` on its own line. Captures input when not empty. |

### Conditions (`src/conditions.ts`)

Four WSDOT sources, matched to a camera by road and distance:

| Source | Limit | Shown |
| --- | --- | --- |
| Traffic flow | Same road, 0.5 mi, under 30 min old | Nearest station per direction: `NB: Clear`, `SB: Stop and go` |
| Weather | 5 mi, under 3 h old | Temperature; `Wind: 5 mph` from 5 mph |
| Mountain passes | Same road, 3 mi | `Road:` condition, and restrictions as alerts; temperature and `Sky:` if under 12 h old |
| Alerts | Same road, 3 mi or spanning the camera's milepost | Up to 3, nearest first. Rest area, road report, pass report and special event notices are left out, as is work starting more than a day ahead |

- `Store.refreshConditions()` runs when a camera is opened, at most every two
  minutes unless Refresh is used. A source that fails keeps its last data.
- When an expanded camera has conditions, the glasses scroll the
  text themselves and report a scroll only at its top or bottom, which moves to
  the previous or next camera. Moving updates the page in place. Only a text too
  long for its box needs a new page, so the next one starts at the top.
- A new page clears its pictures, so `select()` in `src/hud/hud.ts` avoids one, and
  `Display.image()` skips a picture that is already on the glasses.
- The phone shows the same text under the picture of the open camera.

### Search

| Name | Type | x,y,w,h | Purpose |
| --- | --- | --- | --- |
| `hint` | text | 8,60,560,68 | `Say a road or a place,\nlike "I-90" or "Snoqualmie"` at brightness 2. |
| `panel` | text (border, radius 12, padding 10) | 8,136,560,104 | State or error message, fitted to 536 px. |
| `footer` | text | 18,176,540,56 | Animated rule plus action hint; padding 0, brightness 2. |

The panel and footer are separate text boxes: the panel shows `Listening...`,
`Searching...`, or the failure message; the footer shows the animated rule and
the input hint.

## Glasses controls

Input mapping lives in `src/hud/input.ts`. A missing `eventType` means
`CLICK_EVENT`; `DOUBLE_CLICK_EVENT` maps to back and comes only from the host;
`LONG_PRESS_EVENT` maps to hold; `LONG_PRESS_RELEASE_EVENT` maps to release;
`FOREGROUND_EXIT_EVENT` maps to background; `FOREGROUND_ENTER_EVENT` redraws
the current screen. Other events (for example IMU reports) are ignored.

| Screen | Scroll up/down | Click | Double-click | Menu |
| --- | --- | --- | --- | --- |
| Folders | Select a folder, wrapping; ignored when no folders are loaded. | Open Cameras for the selected folder if it has cameras (empty Favorites does not open); when the road list is empty, click loads cameras. | Exit with `shutDownPageContainer(1)`. | Refresh reloads roads; Favorites opens the Favorites folder when non-empty; Search starts listening. |
| Cameras | Change camera, wrapping (needs 2+ cameras); buffered pictures are sent at once, others after a 400 ms settle; preview pictures are replaced without blanking. | Expand the camera. | Back to Folders. | Refresh refetches the image fresh; Favorites opens the Favorites folder when non-empty; Search starts listening. |
| Cameras (expanded) | Change camera, wrapping (needs 2+ cameras); a ready picture shows at once; otherwise the old one stays until the new one loads, 250 ms after scrolling stops. | Add the camera to Favorites or remove it; the star at the top right changes in place. | Back to the camera list. | Refresh refetches the image fresh; Favorites opens the Favorites folder when non-empty; Search starts listening. |
| Search | Ignored. | Listening (menu-started): finish. Failed: try again. | Cancel to Folders from any search phase. | Search restarts listening; Favorites switches screens; Refresh reloads roads. |

Holding (`hold`) an expanded camera puts it on the Dashboard widget or takes it off
(`Store.toggleWidget()`); the header says what happened for 2.5 s. On the phone the
pin beside the heart does the same. A camera that is not a favorite becomes one, a
third camera replaces the older of the two, and the last one stays.

Holding on any other non-search screen starts Search with `held = true`;
releasing (`release`) finishes it. On a held search, click is ignored and
release finishes; hold on a failed Search retries in held mode. Leaving the
foreground while on Search returns to Folders. Search has a 6 s listening limit
that finishes automatically.

## Search and voice

### States and footer

- **Listening**: panel `Listening...`; footer is
  `${listeningRule(step)}\n[Tap to search]` for a menu-started search or
  `[Release to search]` for a held search.
- **Working**: panel `Searching...`; footer is
  `${workingRule(step)}\n[Double-tap to cancel]`. The transcription request is
  in flight.
- **Failed**: panel shows the error (`Did not catch that`, `No cameras for
  "<heard>"`, `Microphone unavailable`, `Voice search is offline`, `Too many
  searches. Wait a minute`, `Voice search failed (<status>)`); footer is
  `${RULE}\n[Tap to try again]`. Click or hold retries.

The panel and footer update through `Display`; the footer animation runs every
100 ms (`ANIMATION_MS = 100`), incrementing `step`. Because `Display` replaces a
pending job with the same key, only the latest pending footer frame is sent if
the bridge falls behind.

### Animated rules (from Autumn G2)

`src/hud/text.ts` builds all rules from 27 rule cells with connected
characters:

- `RULE` is 27 `─` characters.
- `listeningRule(step)` grows and shrinks a thick `━` band in the center. The
  half-width cycles `[1, 2, 3, 4, 3, 2]` by `step % 6`, flanked by `════` and
  `─` padding; the mirrored sides keep it centered.
- `workingRule(step)` scrolls the 20-character wave `────════━━━━════────` across
  the 27 cells from left to right, starting at `(step % 24) * 2 - 20` and
  filling off-wave cells with `─`.

Every frame has the same 27 cells and stays within the 540 px footer width.

### Matching (`src/search.ts`)

- `words()` lowercases, joins `I`/`SR`/`US` with their number (`I-90`, `i 90`,
  `I90` -> `i90`), strips `interstate`/`highway`/`hwy`/`state route`/`route`
  before digits, abbreviates street/avenue/road/boulevard/drive/highway/mount/
  junction, and splits on non-alphanumerics.
- A camera's target words are its road words, the numeric part of `I`/`SR`/`US`
  road tokens, and the words of `shortTitle(title)`; mileposts are never in the
  target, so a number query cannot match a milepost.
- `searchCameras()` requires every query word to prefix-match some target
  word; exact whole-word matches are counted and sort first, then cameras whose own
  road was named (stable otherwise).
  `searchRoads()` applies the same rule to road names only.
- `spokenQuery()` lowercases, strips punctuation, normalizes `eye` -> `I`,
  `u s` -> `US`, `s r` -> `SR`, removes filler words, and converts spoken
  numbers to digits (`oh` = 0, tens plus units, so "five twenty" -> 520 and
  "four oh five" -> 405). It tries the plain phrase and digit phrase, then
  corrects misheard non-numeric words by edit distance (1 edit for 5-7 letters,
  2 for 8+, none below 5), then tries the longest single words over 3
  characters or containing digits. It returns the first candidate that finds a
  camera, or `''`.
- The phone search bar uses `searchCameras()` and `searchRoads()` directly:
  results show matching road rows, up to 50 camera rows, and a
  `"<n> more. Keep typing to narrow it down."` line past 50. `store.query` and
  `store.results` are shared with the glasses in memory.

### Speech-to-text

- `GlassesVoice` records only between `start()` and `stop()`/`cancel()`. It
  calls `audioControl(true, AudioInputSource.Glasses)`, collects
  `audioEvent.audioPcm` chunks, and wraps them as a 16 kHz, 16-bit mono WAV.
  Recordings under 0.3 s return `''`; capture caps at about 10 s of audio.
- `stop()` posts the WAV to `/transcribe` in dev or
  `https://roadview-voice.roadview.workers.dev/transcribe` in release, with a
  15 s timeout. It maps fetch failures to `Voice search is offline`, HTTP 429
  to `Too many searches. Wait a minute`, and other non-OK responses to
  `Voice search failed (<status>)`.
- **Development**: `vite.config.ts` starts `LocalTranscriber`
  (`tools/transcribe.ts`) when the dev server listens. It spawns
  `python3 tools/transcribe.py <HINT>` and feeds it length-prefixed WAVs one at
  a time. `tools/transcribe.py` needs `python3` with `faster-whisper`; it loads
  `WhisperModel("base.en", device="cpu", compute_type="int8",
  cpu_threads=4)`. `POST /transcribe` accepts bodies up to 1,000,000 bytes and
  replies `{ text }` or an error (`400` malformed, `502` transcription failed).
  The shared hint in `worker/voice/hint.ts` biases names such as I-5, I-90,
  SR 520, Snoqualmie Pass, and Stevens Pass.
- **Release**: `src/speech.ts` points at the separate `worker/voice` Worker
  (Workers AI `@cf/openai/whisper-large-v3-turbo`, rate limit 10 per 60 s per
  IP, max 10 s WAV). Deploy it with `npx wrangler deploy` in `worker/voice`. A 6 s
  search uses about 5 of the 10,000 free Workers AI units a day.
- **Dev canned speech**: in dev with a bridge (simulator or Even app),
  `?say=<text>` (for example `?say=I-90`) replaces the microphone with
  `cannedVoice(text)`, which resolves that text after 2.5 s without recording
  or network, then runs normal matching.

## Display queue (`src/hud/display.ts`)

`Display` is the only writer to the glasses bridge.

- One host call runs at a time; calls never overlap. Start a new drain when the
  queue is idle; otherwise jobs wait.
- Priorities: page (`0`), text (`1`), image (`2`). Jobs with higher priority run
  first; same-priority jobs stay in insertion order.
- Enqueueing a job with the same key replaces an older pending job with that
  key. Keys are `page`, each text box name, and each image box name. So only the
  latest pending text or image for a container is sent.
- `show(page)` drops every pending job immediately, builds the new container
  IDs in `images -> text -> capture` order with `zOrderIndex = id - 1`, and
  enqueues the page job. On page success it sets `imagesReadyAt = now + 100 ms`;
  image jobs wait until that time before sending so the host has registered the
  new image containers. The wait rechecks the queue in case a higher-priority
  job arrived.
- `show(page)` calls `createStartUpPageContainer` until one succeeds. A
  `success` result or any later `rebuildPageContainer` success sets `started`.
  `invalid` also falls through to `rebuildPageContainer` (the host returns it
  when a page already exists, such as after a WebView reload). Any other create
  result fails the page job.
- Text jobs call `textContainerUpgrade` with the container ID/name,
  `contentOffset: 0`, `contentLength: content.length || 1`, and
  `content: content || ' '`; a `false` result throws.
- Image jobs call `updateImageRawData`; the result must pass
  `ImageRawDataUpdateResult.isSuccess(result)`.
- Every bridge call uses a 10 s timeout (`Glasses did not respond`). A failed
  job is logged as `[display] <key>: <message>` and the queue continues with the
  next job.
- `text(name, content)` and `image(name, png)` ignore names that are not on the
  current page.

## States

- `src/states.ts` lists the states: name, agency, whether an access code is needed,
  and search examples. **Settings → Cameras → State** switches (`Store.setState()`);
  only one state is loaded at a time. In development `?state=CA` starts in it.
- Washington's lists need a WSDOT access code. The proxy adds Road View's own (the Worker
  secret `WSDOT_CODE`) and shares one copy of each list: an hour for cameras, 3 minutes
  for traffic, weather, passes and alerts. When WSDOT refuses that code the proxy answers
  401, and the app uses the user's own code or asks for one (`Store.canLoad`, `getJSON()`).
- Favorites of every state are kept in one list, and only those of the loaded state
  show. In a state without favorites, the widget keeps the cameras it had.
- California (`src/caltrans.ts`): 12 CSV files, one per Caltrans district, about 5.6 MB
  or 0.5 MB compressed. The proxy marks them as `text/plain`, or Cloudflare would not
  compress them, and keeps them for an hour. `cameraName()` cuts each district's own
  prefixes and shorthand down to the place; `place` is the town, which search also finds.
- About one Caltrans camera in five sends a white "Temporarily Unavailable" card.
  `isOfflineCard()` spots it, and the glasses say `Camera is offline` instead.
- Iowa, Illinois and Kentucky (`src/arcgis.ts`) publish an open ArcGIS layer: one request,
  10 to 100 KB compressed, kept by the proxy for an hour. `resultType=standard` returns all
  rows at once. The proxy allows only these three layers (`worker/src/hosts.ts`).
  - Iowa: `linear_reference` is the milepost. The view of weather and rest area cameras is
    in `ImageName`. About one camera in eight has no picture (404).
  - Illinois: one entry for each direction of a crossing, no mileposts, so cameras are in
    order along the main direction of the road. Local streets are grouped by county.
    Chicago's expressway cameras name only the cross street; `nearestInterstate()` finds
    the road. Offline cameras send one of two files, known by their size.
  - Kentucky: I-71/75 is listed under I-75, whose mileposts it has. Indiana's cameras are
    left out; most no longer work.
- New Mexico (`src/new-mexico.ts`): the list behind nmroads.com. No mileposts, so cameras are
  in order along the road, as in Illinois. Offline cameras send the 511 logo, known by its size.
- A picture that answers 404 also shows as `Camera is offline`.
- `fitName()` keeps the direction when a name is cut in the list: `Fayette S..., N`.
- Traffic, weather, pass reports and alerts are WSDOT's. `conditionsFor()` ignores
  cameras south of latitude 45, since other states share road numbers and mileposts.
