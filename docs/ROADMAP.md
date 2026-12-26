# Roadmap

Open work only. Current screens: Folders, Cameras (list), Cameras (expanded),
Search.

## Confirm ring double-click on real hardware

Double-click comes only from the host `DOUBLE_CLICK_EVENT`. Confirm on real G2
hardware that the ring sends double-click reliably for back navigation
(expanded -> Cameras list; Cameras list -> Folders; Folders -> exit
confirmation), and for cancelling Search.

## Deploy the updated camera proxy Worker

`worker/src/hosts.ts` allows non-WSDOT camera hosts, but `app.json` whitelists
only the Road View proxy and voice worker, not upstream camera hosts. Deploy
the updated camera proxy Worker so those cameras load in production.

## Test microphone and hold gesture on real G2 hardware

Voice search uses the `g2-microphone` permission and records glasses audio only
while searching. Verify microphone capture (`audioControl` / `audioEvent`),
transcription, hold/release from the lists, the 6 s limit, and cancel/retry
on real G2 hardware.

## Auto-skip cameras without images

Current behavior: a failed image fetch shows an error in Cameras list or the
expanded view and leaves the user on that camera. Change Cameras list and
expanded scrolling/entry to advance to the next camera that returns an image,
and show an error only when none of the cameras in the folder has an image.

## More states

Checked December 26, 2026. Each state publishes its own camera list, so each needs an
adapter that returns the same `Road[]` as `src/api.ts`, its picture hosts in
`worker/src/hosts.ts`, and its own road map data.

| Source | Cameras | Key |
| --- | --- | --- |
| California (Caltrans CWWP2, 12 district files) | 3,455 with pictures | none |
| Iowa (public ArcGIS layer) | 1,236 | none; terms not read yet |
| Oregon (TripCheck API) | not counted | free account; terms to accept |
| Ohio (OHGO API) | not counted | free registration |
| Idaho, Utah, Arizona, Georgia, Wisconsin, Alaska, Louisiana, Connecticut | not counted | one per state, 10 calls a minute; all use the same 511 format |
| Nevada | same 511 format | new keys are not being approved |
| Maryland (CHART) | 554 | none, but video only, no still pictures |

- The Caltrans files total about 11 MB uncompressed, too much for a phone: make a
  short list per state on a schedule and serve that.
- 511 keys belong in the Worker, which must cache the list to stay under the limit.
- Traffic, weather, pass reports and alerts (`src/conditions.ts`) come only from WSDOT.
  Other states start with pictures only.
- The voice hint (`worker/voice/hint.ts`) and `inWashington()` are for Washington.
