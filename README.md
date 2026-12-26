<p align="center">
  <img src="assets/logo.svg" width="144" alt="RoadView pixel logo: a green highway passing under a bridge">
</p>

<h1 align="center">Road View</h1>

<p align="center">
  <strong>Live highway cameras from six states on your Even G2 glasses.</strong><br>
  See the road, the traffic and the weather before you get there.
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> ·
  <a href="#on-the-glasses">Glasses UI</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/README.md">Docs</a>
</p>

You're about to head over the pass. Is it snowing up there? Is I-5 moving?
Road View puts your state's live cameras on your glasses, so a glance answers it.
In Washington, the traffic, weather and alerts around each one come along.

It runs inside the Even Realities app: the phone manages your cameras, and the
576 × 288 glasses display shows them.

## What it does

- **Live cameras.** Every active camera the state lists, grouped by road. Choose
  Washington, California, Illinois, Iowa, Kentucky or New Mexico in Settings. No
  access code needed.
- **Conditions beside the picture** (Washington)**.** Temperature, traffic in each direction,
  sky, wind, mountain pass reports and alerts, when WSDOT has them near the
  camera.
- **Carousel.** The open camera sits in the middle, with the previous and next
  ones fading out above and below. The neighbors load ahead of time, so
  scrolling doesn't wait for a download.
- **Expanded view.** A bigger picture with the road report and up to three
  nearby alerts written out.
- **Road maps.** Open a road on the phone to see its cameras where they really
  are. Tap one to see its picture, save it, or put it on the glasses. Your own
  location is optional and stays on the phone.
- **Favorites.** Tap the heart on the phone, or tap an open camera on the
  glasses. They become the first folder on the glasses.
- **Dashboard widget.** One or two favorites of your choice (tap the pin on the
  phone, or hold on an open camera on the glasses), with traffic,
  temperature and alerts, without opening the app. Expand it to read the
  alerts. It updates every 10 minutes while the Even app is running (2.5.0 or newer).
- **Search.** Type a road or a place on the phone, or say it on the glasses: choose
  Search in the menu, or hold while you talk. The matching cameras open as a list.
- **Your look.** Light, dark or system theme on the phone. For the glasses:
  switches for the carousel, camera names, group icons and nearby roads, contrast, brightness and sharpness
  with a live preview, and the size of the pictures.

## Screenshots

All screenshots use the built-in demo: real cameras with saved sample
conditions.

### Glasses

**Open camera**

![Open camera with road conditions and an alert on the glasses](listing/1-open-camera.png)

**Camera list**

![Camera list and carousel on the glasses](listing/2-camera-list.png)

**Favorites**

![Favorites on the glasses](listing/3-favorites.png)

**Traffic and alerts**

![Camera with traffic and a long alert on the glasses](listing/4-alerts.png)

**Roads**

![Road list with a map of the selected road on the glasses](listing/5-roads.png)

### Phone

| Roads and search | Road map | Settings |
| --- | --- | --- |
| ![Road list and search on the phone](screenshots/phone-roads.png) | ![Road map with cameras on the phone](screenshots/phone-map.png) | ![Settings on the phone](screenshots/phone-settings.png) |

## On the glasses

Scroll to move, tap to go deeper, double-tap to go back.

| Screen | What you see | Tap |
| --- | --- | --- |
| **Folders** | Favorites, then every road, with its map on the right | Opens the folder |
| **Cameras** | The camera list, the carousel, and conditions beside the picture | Opens the camera |
| **Open camera** | A 384 × 240 picture with all conditions as text; ★ at the top right marks a favorite | Saves it to Favorites, or removes it |

When the expanded text is longer than the screen, scrolling moves through it
first and then on to the next camera. The menu has **Search**, **Refresh**
and **Favorites**.

## On the phone

- **Roads:** search, favorites, and every road.
- **Road map:** the road's cameras on a map without names. Tap near a dot or use
  the arrows; long roads can be dragged. The glasses icon opens the camera there,
  and is yellow while the glasses show it.
- **Favorites and search:** the live picture with traffic, weather and alerts.
- **Settings:** your state, the glasses connection
  and battery, how things look on the glasses, your location on the map, and a
  debug log.

Favorites and settings are saved on your phone. If Road View's own WSDOT access code
ever stops working, Settings asks for a free one of yours.

## Quick start

You need Node.js. The demo runs without an access code:

```bash
npm install
npm run dev        # terminal 1: http://localhost:5173
npm run sim:demo   # terminal 2: glasses simulator with sample data
```

For live data, run `npm run sim`. Washington then needs a free access code from
[wsdot.wa.gov/traffic/api](https://wsdot.wa.gov/traffic/api/): add it in **Settings**, or
set `WSDOT_CODE` before `npm run dev`. Voice search in development
also needs `python3` with `faster-whisper`.

## Checks and builds

```bash
npm run check      # types
npm test           # unit tests
npm run build      # single-file build in dist/
npm run package    # all of the above, packed as road-view.ehpk
```

To put a version on the private beta, raise `version` in `app.json` and
`package.json`, then:

```bash
npx evenhub login
npm run package
npm run upload -- -m "What changed"
npx evenhub promote <version> --to beta
```

Public release happens in the [Even Hub portal](https://hub.evenrealities.com).
The listing text, screenshots and privacy policy are in [`listing/`](listing/listing.md).

## Documentation

- [`docs/README.md`](docs/README.md) — index
- [`docs/UI.md`](docs/UI.md) — phone and glasses layouts, controls, search and voice
- [`docs/IMAGE-RENDERING.md`](docs/IMAGE-RENDERING.md) — how pictures are loaded, buffered and drawn
- [`docs/EVEN-HUB.md`](docs/EVEN-HUB.md) — SDK reference and packaging
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — open work

Camera images and road data come from the Washington State Department of
Transportation (WSDOT), the California Department of Transportation (Caltrans),
the Illinois Department of Transportation (Gateway Traveler Information,
[CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)), the Iowa Department
of Transportation, the Kentucky Transportation Cabinet and the New Mexico Department
of Transportation (NMRoads), and the other roads,
coastline and lakes from the US Census Bureau. Road View is not affiliated with any
of them.
