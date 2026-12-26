# Dashboard widget

The widget shows one or two favorites on the glasses Dashboard: the first two, or
those picked under Dashboard widget in the phone settings (`widgetChoice`). Each
has its name above the picture and text beside it. The small view has traffic,
temperature and the number of alerts. The expanded view has no traffic: it shows
temperature and wind beside the name, and the alerts and pass report beside the
picture. Alerts are divided so that as many different ones as
possible are written out (`divideAlerts()`); if both only have the same one, both show it. A single camera also has the sky in the small view. Boxes cannot move, so a single camera has its own text boxes (`below`,
`only`) over the second camera's boxes, which are empty then.

None of the app's code runs there: the Even app requests data from our Worker and
draws the answer.

1. `Store.saveWidget()` saves name, road, position and picture address of the
   favorites as `widgetCameras` (`src/widget.ts`), when the camera list loads and
   when a favorite changes. After an update, the app has to be opened once.
2. The Even app sends that to `GET /widget?cameras=` on `roadview-proxy` every 10
   minutes while it is running and the widget is on the Dashboard.
3. `worker/src/widget.ts` fetches both pictures and, for Washington cameras, WSDOT's traffic,
   weather, pass and alert lists, and returns finished text. It uses the matching
   rules of the app (`src/conditions.ts`).

`worker/src/main.ts` is the entry point on Cloudflare and adds the picture converter.

## Files

`public/widget/` is written by `tools/widget-files.py`: `layout.json` (both
views), `manifest.json` (request, bindings and sample content) and `icon.png`.
`evenhub pack` checks them. Sample texts can be at most 32 bytes each.

## Limits

- An image box is at most 100x100, a view has at most four, and the Even app crops
  pictures to their box. So the Worker scales each picture, whole, to 168x100 and
  splits it over two boxes. It gets the default look of the app's own pictures.
- Cloudflare's free plan allows 10 ms of processing per request, so this is done
  by `worker/src/picture.wasm`, a decoder that only makes the brightness, straight
  at 1/2, 1/4 or 1/8 size. Its source is `worker/wasm/picture.ts`
  (AssemblyScript); run `npm run wasm` after a change. It reads baseline JPEG
  only, which is what WSDOT sends; a picture in another format is left out.
- One refresh is one Worker request. The free plan's 100,000 a day are shared with
  the app's own requests and cover about 690 phones all day at 10 minutes. Past
  the limit both stop until midnight UTC. The interval is part of the package, so
  changing it takes a release.
- The widget has no tap actions and cannot scroll: the Even app cuts text off at the
  end of its box, so the Worker shortens it with "...". The simulator cannot show it.

## Deploying the Worker

From `worker/`: `npx wrangler login`, `npx wrangler secret put WSDOT_CODE` (the
WSDOT access code used for everyone's app and widget) and `npx wrangler deploy`. Without
the secret the widget shows pictures and names only. Deploy before releasing an
app version that needs a new field.
