# Layout options (parked)

The practice screen ships with **C**. A, B and D are kept here as the menu for later,
so adding them is a layout swap over the same pose pipeline, not a rebuild.

Source sketches: [ui-options.html](./ui-options.html)

| | Layout | What it is | Why you'd turn it on |
|---|---|---|---|
| **A** | Overlay ghost | Camera full-bleed, Reference Skeleton dashed over your body, no reel video | Purest "step into the shape". Best when the learner already knows the reel |
| **B** | Side by side | Reel left, you right, one score | First minute of any session, and the fallback if overlay reads badly at real latency |
| **C** | Overlay + PIP reel | Ghost on you, the actual reel small in the corner | **Shipped.** Ghost teaches shape, PIP keeps style/music context |
| **D** | Coach view | Reel \| you \| per-limb score bars | Drilling one limb. The numbers are the least reliable thing in the app, so it waits |

## What each one needs from the core

All four read the same three things: `frames` (Reference Skeleton per timestamp),
the live `Pose`, and `similarity` per limb. None of them need a different pipeline.

- A: ghost only → `ghostMapper` + `drawPose(ref)` with `dash`. No `<video>` on screen.
- B: `drawPose(ref)` in a second canvas pane, unmirrored.
- C: current build.
- D: needs `limbDiffs` surfaced per limb instead of averaged (already returns them).

## Rules that apply to all of them

1. **Mirror.** Camera is mirrored; the ghost is mirrored with it so "your left" matches
   "the dancer's left" on screen. The PIP reel stays unmirrored — it's a video, not a mirror.
2. **Ghost is fitted, not pasted.** Scaled and anchored by torso length and hip midpoint,
   so a dancer far from their camera still lands on your body.
3. **Sync is the whole feature.** The ghost is read at `reel.currentTime`. Any layout that
   compares across time (D especially) inherits that as its accuracy ceiling.

## Deferred with these layouts

- Record-a-Rep: capture your take, diff against the reel, replay both. Layout-independent.
- Static-pose mode: pause the reel on a beat, match a frozen ghost. This is the fix if
  live sync ever feels drifty.
- 8-count dots and timeline scrubber (drawn in the sketches, not built).
