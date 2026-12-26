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

Washington and California are in. A state needs: an entry in `src/states.ts`, a camera
list reader like `src/caltrans.ts`, its picture hosts in `worker/src/hosts.ts`, its map
in `tools/map-data.py`, and its place names in `worker/voice/hint.ts`.
Checked December 26, 2026:

| Source | Cameras | Key |
| --- | --- | --- |
| Iowa (public ArcGIS layer) | 1,236 | none; terms not read yet |
| Oregon (TripCheck API) | not counted | free account; terms to accept |
| Ohio (OHGO API) | not counted | registration |
| Idaho, Utah, Arizona, Georgia, Wisconsin, Alaska, Louisiana, Connecticut | not counted | one per state, 10 calls a minute; all use the same 511 format |
| Nevada | same 511 format | new keys are not being approved |
| Maryland (CHART) | 554 | none, but video only, no still pictures |

- 511 keys belong in the Worker, which must cache the list to stay under the limit.
- California has no traffic, weather or alerts yet. Caltrans publishes lane closures,
  chain controls and road weather as separate files.
