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

Washington, California, Illinois, Iowa, Kentucky and New Mexico are in. A state needs: an entry in
`src/states.ts`, a camera list reader (`src/arcgis.ts` for ArcGIS layers), its hosts in
`worker/src/hosts.ts`, its map in `tools/map-data.py` (`census()` works for any state)
and `src/map/geometry.ts`, and its place names in `worker/voice/hint.ts`.
Checked December 26, 2026:

| Source | Cameras | What is missing |
| --- | --- | --- |
| Oregon (TripCheck API) | not counted | free account with password |
| Ohio (OHGO API) | not counted | free account with password |
| Idaho, Utah, Arizona, Georgia, Wisconsin, Alaska, Louisiana, Connecticut, North Carolina | not counted | free account with password for a key, one per state; all use the same 511 format |
| Nevada | same 511 format | new keys are not being approved |
| Michigan (MiDrive) | 811 | no key, but [Michigan.gov's terms](https://www.michigan.gov/policies) forbid automated access and showing its images without written permission |
| Nebraska | 841 | open layer, but over half of the pictures are missing |
| Maryland, Delaware, Missouri, Arkansas | - | video only, no still pictures |

- Keys belong in the Worker, one for everybody, and it must cache the list to stay under
  the limit (as `WSDOT_LISTS` in `worker/src/index.ts`). Limits per key: 511 sites 10 calls a
  minute; Ohio "for example" 25 a second, and its terms allow one key for many users;
  Oregon and WSDOT publish no number. Cloudflare's free plan allows 100,000 requests a
  day, pictures included, so that runs out first.
- Only Washington has traffic, weather and alerts. Caltrans publishes lane closures,
  chain controls and road weather as separate files.
