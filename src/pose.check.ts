import assert from "node:assert/strict";
import { adiff, angleAt, at, ghostMapper, limbDiffs, similarity, splitSteps, type Frame, type LM, type Pose } from "./pose.ts";

const p = (x: number, y: number, visibility = 1): LM => ({ x, y, visibility });

// --- angles ---
assert.equal(Math.round(angleAt(p(0, 0), p(0, 1), p(1, 1))), 90, "right angle");
assert.equal(adiff(179, -179), 2, "wraps across the ±180 seam");
assert.equal(adiff(0, 90), 90);
assert.equal(adiff(10, 10), 0);

// --- a readable dancer ---
const base: Pose = [];
base[0] = p(0.5, 0.22);
base[11] = p(0.45, 0.3);
base[12] = p(0.55, 0.3);
base[13] = p(0.38, 0.42);
base[14] = p(0.62, 0.42);
base[15] = p(0.33, 0.52);
base[16] = p(0.67, 0.52);
base[23] = p(0.47, 0.55);
base[24] = p(0.53, 0.55);
base[25] = p(0.45, 0.75);
base[26] = p(0.55, 0.75);
base[27] = p(0.44, 0.93);
base[28] = p(0.56, 0.93);

assert.equal(similarity(base, base), 100, "identical poses score 100");

const armUp = base.map((q) => ({ ...q }));
armUp[13] = p(0.3, 0.26);
armUp[15] = p(0.22, 0.1);
const armDiff = limbDiffs(armUp, base);
assert.ok(armDiff.armL! > 40, `raised arm should cost real points, got ${armDiff.armL}`);
assert.equal(armDiff.armR, 0, "the other arm is untouched");
assert.ok(similarity(armUp, base)! < 90);

// an invisible joint drops its limb instead of scoring garbage
const hidden = base.map((q) => ({ ...q }));
hidden[15] = p(0.33, 0.52, 0.1);
assert.equal(limbDiffs(hidden, base).armL, undefined);

// --- timeline ---
const frames: Frame[] = [
  { t: 0, pose: base },
  { t: 1, pose: armUp },
];
const halfway = at(frames, 0.5)!;
assert.ok(Math.abs(halfway[15].x - (base[15].x + armUp[15].x) / 2) < 1e-9, "interpolates between frames");
assert.equal(at([], 0), null);

// --- ghost fits onto your body ---
const userPx: Pose = base.map((q) => ({ ...q }));
userPx[11] = p(610, 200);
userPx[12] = p(690, 200);
userPx[23] = p(600, 400);
userPx[24] = p(700, 400);
const ghost = ghostMapper(userPx, base, 1)!;
const [gx, gy] = ghost({ x: 0.5, y: 0.55 });
assert.ok(Math.abs(gx - 650) < 1e-6 && Math.abs(gy - 400) < 1e-6, "hip midpoint lands on your hip midpoint");
const [lx] = ghost(base[23]);
assert.ok(lx < gx, "your left hip stays left of centre");
const [nx, ny] = ghost(base[0]);
assert.ok(ny < 400, "head lands above the hips");
assert.ok(nx > 0, "head stays on screen");

const armless: Pose = base.map((q) => ({ ...q }));
armless[11] = p(0.45, 0.3, 0.1);
assert.equal(ghostMapper(userPx, armless, 1), null, "no readable torso, no ghost");

// --- steps ---
// 12 s at 30 fps, constant-speed drift with two dead-still phrases at ~3.4 s and ~6.8 s.
// Constant speed means the only quiet frames are the gaps, so cuts must land on them.
const timeline: Frame[] = Array.from({ length: 361 }, (_, i) => {
  const t = i / 30;
  const still = (t > 3.1 && t < 3.7) || (t > 6.5 && t < 7.1);
  const x = still ? 0 : t * 0.05;
  return { t, pose: base.map((q) => ({ ...q, x: q.x + x })) };
});
const cuts = splitSteps(timeline);
assert.ok(cuts[0] === 0, "starts at the reel's first frame");
assert.equal(cuts[cuts.length - 1], timeline[timeline.length - 1].t, "ends at the reel's last frame");
assert.ok(cuts.some((c) => c > 3.0 && c < 3.8), `a cut lands in the first gap, got ${cuts.join(", ")}`);
assert.ok(cuts.some((c) => c > 6.4 && c < 7.2), `a cut lands in the second gap, got ${cuts.join(", ")}`);
for (let i = 1; i < cuts.length; i++) {
  const d = cuts[i] - cuts[i - 1];
  assert.ok(d >= 1.1 - 1e-9 && d <= 2.9, `step ${i} is ${d.toFixed(2)}s, outside 1.1–2.9`);
}
assert.deepEqual(splitSteps([{ t: 0, pose: null }]), [0], "an empty reel still yields one step");

console.log("pose math ok");
