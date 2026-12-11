// Pure pose math. No DOM, no MediaPipe — so `npm run check` can run it directly.

export type LM = { x: number; y: number; z?: number; visibility?: number };
export type Pose = LM[];
export type Frame = { t: number; pose: Pose | null };
export type Limb = "armL" | "armR" | "torso" | "legL" | "legR";

export const IDX = {
  NOSE: 0,
  LSH: 11, RSH: 12, LEL: 13, REL: 14, LWR: 15, RWR: 16,
  LHIP: 23, RHIP: 24, LKN: 25, RKN: 26, LAN: 27, RAN: 28,
} as const;

export const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
];

/** A point the skeleton can be drawn or measured from. */
const seen = (p?: LM) => !!p && (p.visibility ?? 1) > 0.5;

const DEG = 180 / Math.PI;

/** Interior angle at `b`, in degrees. */
export const angleAt = (a: LM, b: LM, c: LM) =>
  Math.atan2(c.y - b.y, c.x - b.x) * DEG - Math.atan2(a.y - b.y, a.x - b.x) * DEG;

/** Angle of the vector a→b, in degrees (y grows downward). */
export const dir = (a: LM, b: LM) => Math.atan2(b.y - a.y, b.x - a.x) * DEG;

/** Shortest distance between two angles, 0–180. */
export const adiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

const mid2 = (a: LM, b: LM) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Per-limb angle error in degrees. A limb is omitted when either side is not visible,
 * so a half-in-frame dancer still scores the limbs we can see.
 */
export function limbDiffs(user: Pose, ref: Pose): Partial<Record<Limb, number>> {
  const out: Partial<Record<Limb, number>> = {};

  const joint = (s: number, e: number, w: number): number | null => {
    if (!(seen(user[s]) && seen(user[e]) && seen(user[w]) && seen(ref[s]) && seen(ref[e]) && seen(ref[w]))) return null;
    const bend = adiff(angleAt(user[s], user[e], user[w]), angleAt(ref[s], ref[e], ref[w]));
    const aim = adiff(dir(user[s], user[e]), dir(ref[s], ref[e]));
    return 0.5 * bend + 0.5 * aim;
  };

  const aL = joint(IDX.LSH, IDX.LEL, IDX.LWR);
  const aR = joint(IDX.RSH, IDX.REL, IDX.RWR);
  const lL = joint(IDX.LHIP, IDX.LKN, IDX.LAN);
  const lR = joint(IDX.RHIP, IDX.RKN, IDX.RAN);
  if (aL != null) out.armL = aL;
  if (aR != null) out.armR = aR;
  if (lL != null) out.legL = lL;
  if (lR != null) out.legR = lR;

  if (seen(user[IDX.LSH]) && seen(user[IDX.RSH]) && seen(user[IDX.LHIP]) && seen(user[IDX.RHIP]) &&
      seen(ref[IDX.LSH]) && seen(ref[IDX.RSH]) && seen(ref[IDX.LHIP]) && seen(ref[IDX.RHIP])) {
    const spineU = dir(mid2(user[IDX.LHIP], user[IDX.RHIP]), mid2(user[IDX.LSH], user[IDX.RSH]));
    const spineR = dir(mid2(ref[IDX.LHIP], ref[IDX.RHIP]), mid2(ref[IDX.LSH], ref[IDX.RSH]));
    const shU = dir(user[IDX.LSH], user[IDX.RSH]);
    const shR = dir(ref[IDX.LSH], ref[IDX.RSH]);
    out.torso = 0.6 * adiff(spineU, spineR) + 0.4 * adiff(shU, shR);
  }

  return out;
}

/** 0–100. 55° of mean limb error is zero; identical poses are 100. */
export function similarity(user: Pose | null, ref: Pose | null): number | null {
  if (!user || !ref) return null;
  const d = Object.values(limbDiffs(user, ref));
  if (!d.length) return null;
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  return Math.max(0, Math.min(100, 100 * (1 - mean / 55)));
}

/** The Reference Skeleton at time `t`, interpolated between the nearest two frames. */
export function at(frames: Frame[], t: number): Pose | null {
  if (!frames.length) return null;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi - 1) {
    const m = (lo + hi) >> 1;
    if (frames[m].t <= t) lo = m; else hi = m;
  }
  const a = frames[lo], b = frames[hi];
  if (!a.pose) return b.pose;
  if (!b.pose || a.t === b.t) return a.pose;
  const k = (t - a.t) / (b.t - a.t);
  return a.pose.map((p, i) => {
    const q = b.pose![i];
    return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, visibility: Math.min(p.visibility ?? 1, q.visibility ?? 1) };
  });
}

export type Ghost = (p: LM) => [number, number];
/**
 * Maps Reference Skeleton points onto the user's body: mirrored, scaled by torso length,
 * anchored at the hip midpoint. `arRef` is the reel's width/height so x is not stretched.
 * Returns null when either torso is unreadable.
 */
export function ghostMapper(userPx: Pose, ref: Pose, arRef: number, unit = 1000): Ghost | null {
  const uSh = seen(userPx[IDX.LSH]) && seen(userPx[IDX.RSH]) ? mid2(userPx[IDX.LSH], userPx[IDX.RSH]) : null;
  const uHip = seen(userPx[IDX.LHIP]) && seen(userPx[IDX.RHIP]) ? mid2(userPx[IDX.LHIP], userPx[IDX.RHIP]) : null;
  const rSh = seen(ref[IDX.LSH]) && seen(ref[IDX.RSH]) ? mid2(ref[IDX.LSH], ref[IDX.RSH]) : null;
  const rHip = seen(ref[IDX.LHIP]) && seen(ref[IDX.RHIP]) ? mid2(ref[IDX.LHIP], ref[IDX.RHIP]) : null;
  if (!uSh || !uHip || !rSh || !rHip) return null;

  const rp = (p: LM) => ({ x: p.x * arRef * unit, y: p.y * unit });
  const rs = rp(rSh), rh = rp(rHip);
  const refLen = Math.hypot(rs.x - rh.x, rs.y - rh.y);
  const userLen = Math.hypot(uSh.x - uHip.x, uSh.y - uHip.y);
  if (refLen < 1e-6 || userLen < 1e-6) return null;

  const s = userLen / refLen;
  return (p: LM) => {
    const q = rp(p);
    return [uHip.x + s * (q.x - rh.x), uHip.y + s * (q.y - rh.y)];
  };
}

const energy = (a: Pose | null, b: Pose | null | undefined) => {
  if (!a || !b) return Infinity; // unreadable gap is never a good cut
  let sum = 0;
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const p = a[i];
    const q = b[i];
    if (!p || !q) continue;
    if ((p.visibility ?? 1) <= 0.5 || (q.visibility ?? 1) <= 0.5) continue;
    sum += Math.hypot(p.x - q.x, p.y - q.y);
    n++;
  }
  return n ? sum / n : Infinity;
};

/**
 * Cuts the Reel into steps of roughly `target` seconds, each cut snapped to the
 * quietest frame nearby — dancers recover between phrases, so that is where a step ends.
 * Returns the step start times plus the reel's end.
 */
export function splitSteps(frames: Frame[], target = 1.8, min = 1.1, max = 2.8): number[] {
  if (frames.length < 2) return [0];
  const first = frames[0].t;
  const last = frames[frames.length - 1].t;
  if (last <= first) return [first];

  const motion = frames.map((f, i) => energy(f.pose, frames[i + 1]?.pose));
  const cuts = [first];
  let cur = first;

  while (last - cur > max) {
    let best = cur + target;
    let quietest = Infinity;
    for (let i = 0; i < frames.length; i++) {
      const t = frames[i].t;
      if (t < cur + min || t > cur + max) continue;
      if (motion[i] < quietest) {
        quietest = motion[i];
        best = t;
      }
    }
    if (last - best < min) best = (cur + last) / 2;
    cuts.push(best);
    cur = best;
  }
  cuts.push(last);
  return cuts;
}
