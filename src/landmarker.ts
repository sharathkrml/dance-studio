import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Frame, Pose } from "./pose";

// Served from public/ so the app works offline and the wasm matches the installed package.
const WASM = "/wasm";
// A/B the model without a rebuild: ?model=full or ?model=heavy (default lite).
const variant = new URLSearchParams(location.search).get("model");
const MODEL = `/models/pose_landmarker_${variant === "full" || variant === "heavy" ? variant : "lite"}.task`;

export type Engine = { reel: PoseLandmarker; live: PoseLandmarker };

// Two VIDEO-mode instances: each keeps its own timestamp clock, so the reel and the
// camera can't starve each other. (1.3 dropped LIVE_STREAM; VIDEO is synchronous.)
const make = async () => {
  const vision = await FilesetResolver.forVisionTasks(WASM);
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL, delegate: "GPU" },
    runningMode: "VIDEO",
    numPoses: 1,
  });
};

export const loadEngine = async (): Promise<Engine> => ({
  reel: await make(),
  live: await make(),
});

/**
 * Samples the reel by seeking, so the result doesn't depend on the tab being
 * visible or on how fast playback happens to decode. ~12 samples per second.
 */
export async function analyzeReel(
  video: HTMLVideoElement,
  engine: PoseLandmarker,
  onProgress: (f: number) => void,
): Promise<Frame[]> {
  const frames: Frame[] = [];
  const wasMuted = video.muted;
  video.muted = true;
  video.pause();

  const seek = (t: number) =>
    new Promise<void>((done) => {
      const go = () => {
        video.removeEventListener("seeked", go);
        done();
      };
      video.addEventListener("seeked", go);
      video.currentTime = Math.min(Math.max(0, t), video.duration - 0.05);
    });

  const step = 1 / 12;
  for (let t = 0; t < video.duration; t += step) {
    await seek(t);
    const r = engine.detectForVideo(video, Math.round(t * 1000));
    frames.push({ t, pose: (r.landmarks?.[0] as Pose) ?? null });
    onProgress(t / video.duration);
  }

  video.currentTime = 0;
  video.muted = wasMuted;
  onProgress(1);
  return frames;
}
