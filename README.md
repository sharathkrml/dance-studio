# Dance Mirror

Upload a dance reel. It reads the reel's skeleton, then draws that skeleton over you from the
webcam so you can step into it. All of it runs in the browser — the reel never leaves the machine.

```bash
npm install
npm run dev        # http://localhost:5173
npm run dev        # open http://localhost:5173/?demo to play the reel as the "camera"
npm run check      # pose math self-check
npm run build
```

`?model=full` or `?model=heavy` swaps the pose model (default `lite`) to A/B accuracy on the same reel.

## What it does

1. **Upload** a reel — one dancer, full body, one continuous shot, ≤30 s.
2. **Analysis** seeks through it at 12 samples per second and stores a skeleton per frame
   (`frames: { t, pose }[]`). Seeking, not playback, so a throttled tab can't half-read a reel.
3. **Steps** cut that timeline every ~1.8 s, each cut snapped to the quietest frame nearby.
4. **Practice** opens the webcam. Every step starts **gated**: the reel is paused on the step's
   first pose and the ghost shows it to you. Stand in it — similarity ≥ 70 for 0.4 s — and the
   step plays, audio and all, then stops at the next pose and waits again.
   The score is the mean joint-angle error across arms, torso and legs, 0–100.
   **Skip step** is the escape hatch when a pose won't land.

## Instagram links

Paste `instagram.com/reel/…` instead of a file. Instagram won't hand a reel to a browser — no
`og:video`, no CORS, login wall — so the **dev server** pulls it with `yt-dlp` and the browser
gets the bytes (`/api/reel` in `vite.config.ts`). Needs `yt-dlp` on PATH; ~20–40 s per reel.

This does not exist on a static deployment: there is nowhere to run `yt-dlp`. The box shows up
anyway and says so when you use it there. Deploying with link import would mean a serverless
function bundling `yt-dlp`, plus Instagram cookies for anything that isn't public — and it will
still get blocked from datacenter IPs. Files are the deployable path.

## Shape of the code

- `src/pose.ts` — pure math: angles, per-limb error, similarity, frame interpolation, ghost
  fitting, step cuts. No DOM, no MediaPipe, so `npm run check` runs it under plain Node.
- `src/landmarker.ts` — MediaPipe Pose Landmarker setup and the reel analysis pass.
  Two VIDEO-mode instances, one per input, so their timestamp clocks don't collide.
- `src/App.tsx` — screens, camera, the single draw loop, controls.
- `public/wasm` + `public/models` — the pose runtime, vendored so the app works offline.

Layout decisions and the parked alternatives: [docs/LAYOUTS.md](docs/LAYOUTS.md).
Vocabulary: [GLOSSARY.md](GLOSSARY.md).

## Not built

- No accounts, no library, no saved progress. One reel per session.
- No take recording or replay — the score is live-only.
- Beats are not detected: steps are cut on quiet frames and fixed length, so a step is not
  guaranteed to be one 8-count. No timeline scrubber either.
- One global tempo: 0.5×, 0.75× or 1×.
- No multi-dancer handling: the detector takes the most confident person and the app refuses a
  reel that doesn't read as one full-body dancer for 60% of its frames.
- `?demo` is dev-only (`import.meta.env.DEV`) and exists to check the draw path without a camera.
