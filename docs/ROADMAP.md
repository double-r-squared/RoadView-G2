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

## Choose and deploy speech-to-text for releases

Release builds post recordings to the separate `worker/voice` Worker (Workers
AI `@cf/openai/whisper-large-v3-turbo`), which is not deployed yet, so voice
search does not work in a release build today. Choose the release
speech-to-text provider and deploy it (or point `TRANSCRIBE_URL` at the chosen
endpoint).

## Test microphone and hold gesture on real G2 hardware

Voice search uses the `g2-microphone` permission and records glasses audio only
while searching. Verify microphone capture (`audioControl` / `audioEvent`),
transcription, hold/release from every screen, the 6 s limit, and cancel/retry
on real G2 hardware.

## Auto-skip cameras without images

Current behavior: a failed image fetch shows an error in Cameras list or the
expanded view and leaves the user on that camera. Change Cameras list and
expanded scrolling/entry to advance to the next camera that returns an image,
and show an error only when none of the cameras in the folder has an image.

## Turning on voice search in released builds

Voice search is off in released builds since 1.8.0: no Search item in the glasses menu, no
hold gesture, and no microphone permission. To turn it on:

1. Deploy `worker/voice`.
2. In `src/main.ts`, create `GlassesVoice` in release builds too.
3. In `app.json`, whitelist `https://roadview-voice.roadview.workers.dev` and
   `/*`, and add the `g2-microphone` permission ("Listens only while you search
   by voice on the glasses.").
