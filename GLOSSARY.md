# Glossary

**Reel** — the reference video the user uploads. One dancer, one continuous shot,
full body, ≤30 s.

**Keypoint** — one of MediaPipe Pose's 33 body landmarks, in normalized `x, y` plus a
`visibility` score. Never compare raw Keypoint positions across two videos.

**Reference Skeleton** — the Reel's Keypoints, extracted once per frame and stored as
`frames: { t, pose }[]`. Immutable after analysis.

**Pose** — the live Keypoints coming off the webcam, one set per frame.

**Ghost** — the Reference Skeleton drawn onto the user's body: mirrored, scaled by torso
length, anchored at the hip midpoint. It is a projection, not a measurement.

**Limb** — one scored unit: left arm, right arm, torso, left leg, right leg.
A Limb score is an angle difference in degrees, mapped to 0–100.

**Similarity** — the mean of the available Limb scores, smoothed over ~0.5 s.
Only meaningful when the Reel is playing: it compares *this instant* of the Reel
with *this instant* of you.

**Step** — one segment of the Reel, 1.1–2.9 s (1.8 s typical), cut at the quietest frame
near each boundary because that is where dancers recover between phrases. `splitSteps`
owns the cut points; a Step is the unit the learner is taught.

**Gate** — the waiting state at the start of a Step. The Reel sits paused on the Step's
first pose and does not play — no audio, no motion — until Similarity against that pose
holds at 70 for 0.4 s. The Ghost during a Gate is the pose to step into.

**Rep** — one pass of the user following the Reel start to finish. Not persisted in v1.
