import { useEffect, useRef, useState } from "react";
import { analyzeReel, loadEngine, type Engine } from "./landmarker";
import { at, BONES, ghostMapper, IDX, similarity, splitSteps, type Frame, type LM, type Pose } from "./pose";

const W = 1280;
const H = 720;
const MAX_S = 30;
const MAX_MB = 120;
const REF = "#22d3ee";
const YOU = "#a3e635";
const GATE = 70; // similarity that opens a step
const HOLD = 400; // ms you must hold it
const LINK_HINT = "Link import runs on the local dev server (it needs yt-dlp). On a deployed site, save the reel and drop the file.";

type Phase = "upload" | "analyzing" | "ready" | "error";
type Pt = [number, number] | null;
type Step = { step: number; gate: boolean; finished: boolean };

// Dev-only: ?demo swaps the webcam for the reel itself, so the whole draw + score
// path can be checked without a camera. The ghost should land exactly on the dancer.
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has("demo");

function coverRect(vw: number, vh: number) {
  const s = Math.max(W / vw, H / vh);
  const w = vw * s;
  const h = vh * s;
  return { ox: (W - w) / 2, oy: (H - h) / 2, w, h };
}

const visible = (p?: LM) => !!p && (p.visibility ?? 1) > 0.5;

function stroke(ctx: CanvasRenderingContext2D, pts: Pt[], color: string, width: number, alpha = 1, dash = false) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (dash) ctx.setLineDash([16, 12]);
  ctx.beginPath();
  for (const [a, b] of BONES) {
    const p = pts[a];
    const q = pts[b];
    if (!p || !q) continue;
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
  }
  ctx.stroke();
  ctx.restore();
}

function head(ctx: CanvasRenderingContext2D, at: Pt, r: number, color: string, alpha = 1) {
  if (!at) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(at[0], at[1], r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("upload");
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState("");
  const [speed, setSpeed] = useState(0.5);
  const [mirror, setMirror] = useState(true);
  const [started, setStarted] = useState(false);
  const [link, setLink] = useState("");
  const [fetching, setFetching] = useState(false);
  const [linkErr, setLinkErr] = useState("");
  const [{ step, gate, finished }, setStep] = useState<Step>({ step: 0, gate: true, finished: false });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reelRef = useRef<HTMLVideoElement>(null);
  const camRef = useRef<HTMLVideoElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const gateFillRef = useRef<HTMLElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const framesRef = useRef<Frame[]>([]);
  const stepsRef = useRef<number[]>([0]);
  const stepRef = useRef(0);
  const gateRef = useRef(true);
  const holdRef = useRef(0);
  const doneRef = useRef(false);
  const arRef = useRef(1);
  const liveRef = useRef<Pose | null>(null);
  const scoreEma = useRef<number | null>(null);
  const rafRef = useRef(0);
  const lastTs = useRef(0);
  const lastFrameTs = useRef(0);
  const mirrorRef = useRef(mirror);
  const seenPoseAt = useRef(0);

  mirrorRef.current = mirror;

  const fail = (msg: string) => {
    setNote(msg);
    setPhase("error");
  };

  async function pick(file: Blob) {
    if (file.type && !file.type.startsWith("video/")) return fail("That file isn't a video.");
    if (file.size > MAX_MB * 1e6) return fail(`Keep reels under ${MAX_MB} MB.`);

    const v = reelRef.current!;
    v.src = URL.createObjectURL(file);
    v.loop = false;
    await new Promise<void>((ok) => {
      v.onloadedmetadata = () => ok();
      v.onerror = () => ok();
    });
    if (!v.videoWidth) return fail("That video wouldn't load. Try an MP4 or WebM.");
    if (v.duration > MAX_S) return fail(`v1 learns from reels up to ${MAX_S}s — this one is ${Math.round(v.duration)}s.`);

    arRef.current = v.videoWidth / v.videoHeight;
    setNote("");
    setProgress(0);
    setPhase("analyzing");

    try {
      engineRef.current ??= await loadEngine();
      const frames = await analyzeReel(v, engineRef.current.reel, setProgress);
      const good = frames.filter((f) => f.pose && visible(f.pose[IDX.LHIP]) && visible(f.pose[IDX.LSH])).length;
      if (good < frames.length * 0.6) {
        return fail("We couldn't find one clear full-body dancer in that reel. Try a clip with a single dancer, shot head to toe.");
      }
      if (frames[frames.length - 1].t < v.duration * 0.8) {
        return fail("That reel didn't read all the way through. Try encoding it as an MP4 and drop it again.");
      }
      framesRef.current = frames;
      stepsRef.current = splitSteps(frames);
      stepRef.current = 0;
      gateRef.current = true;
      doneRef.current = false;
      holdRef.current = 0;
      scoreEma.current = null;
      setStep({ step: 0, gate: true, finished: false });
      v.playbackRate = speed;
      setPhase("ready");
    } catch (e) {
      console.error(e);
      fail(e instanceof Error && e.message.includes("model") ? "The pose model didn't load. Check your connection and reload." : "Something broke while reading the reel. Try again.");
    }
  }

  async function fromLink(e: React.FormEvent) {
    e.preventDefault();
    const url = link.trim();
    if (!url || fetching) return;
    setLinkErr("");
    setFetching(true);
    try {
      const r = await fetch(`/api/reel?url=${encodeURIComponent(url)}`);
      const type = r.headers.get("content-type") ?? "";
      if (!r.ok) throw new Error(type.startsWith("text/plain") ? await r.text() : LINK_HINT);
      if (!type.startsWith("video/")) throw new Error(LINK_HINT);
      await pick(await r.blob());
      setLink("");
    } catch (err) {
      setLinkErr(err instanceof Error ? err.message : "Couldn't load that link.");
    } finally {
      setFetching(false);
    }
  }

  async function start() {    const reel = reelRef.current!;
    // play/pause inside the click unlocks audio for every later step
    const unlock = async () => {
      reel.muted = DEMO;
      reel.playbackRate = speed;
      await reel.play();
      reel.pause();
      reel.currentTime = stepsRef.current[0] ?? 0;
    };

    if (DEMO) {
      await unlock();
      setStarted(true);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return fail("The camera needs https or localhost. Open http://localhost:5173 — the Network URL (192.168.x.x) is plain http and browsers block the camera there.");
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      });
      streamRef.current = stream;
      const cam = camRef.current!;
      cam.srcObject = stream;
      await cam.play();
      await unlock();
      setStarted(true);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      fail(
        name === "NotAllowedError" || name === "SecurityError"
          ? "The browser blocked the camera for this site. Allow it in the address bar, then reload."
          : name === "NotFoundError"
            ? "No camera found. Plug one in or pick another input, then reload."
            : "The camera didn't start. Close other apps using it (Zoom, Meet) and try again.",
      );
    }
  }

  function jump(to: number) {
    const reel = reelRef.current!;
    reel.pause();
    reel.currentTime = Math.min(to, Math.max(0, reel.duration - 0.05));
    holdRef.current = 0;
  }

  const skip = () => {
    if (!started) return;
    const steps = stepsRef.current;
    const i = stepRef.current;
    if (i + 1 >= steps.length - 1) {
      doneRef.current = true;
      jump(steps[steps.length - 1]);
      setStep({ step: i, gate: false, finished: true });
      return;
    }
    stepRef.current = i + 1;
    gateRef.current = true;
    jump(steps[i + 1]);
    setStep({ step: i + 1, gate: true, finished: false });
  };

  const restart = () => {
    const steps = stepsRef.current;
    doneRef.current = false;
    stepRef.current = 0;
    gateRef.current = true;
    scoreEma.current = null;
    jump(steps[0]);
    setStep({ step: 0, gate: true, finished: false });
  };

  // One draw loop: pull a pose off the camera, draw you, draw the ghost, score it,
  // and run the step gate — a step only plays once you are standing in its first pose.
  useEffect(() => {
    if (!started) return;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const cam = camRef.current!;
    const reel = reelRef.current!;
    const engine = engineRef.current!;

    const frame = () => {
      rafRef.current = requestAnimationFrame(frame);
      const src = DEMO ? reel : cam;
      if (src.readyState < 2) {
        if (!DEMO && hintRef.current) {
          hintRef.current.style.opacity = "1";
          hintRef.current.textContent = "No camera image — is another app using it?";
        }
        return;
      }

      const ts = performance.now();
      const dt = lastFrameTs.current ? Math.min(100, ts - lastFrameTs.current) : 0;
      lastFrameTs.current = ts;

      if (!DEMO && ts - lastTs.current > 33) {
        lastTs.current = ts;
        try {
          liveRef.current = (engine.live.detectForVideo(cam, ts).landmarks?.[0] as Pose) ?? null;
        } catch {
          liveRef.current = null; // a dropped frame is better than a black stage
        }
      }

      const rect = coverRect(src.videoWidth, src.videoHeight);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      if (mirrorRef.current) {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(src, rect.ox, rect.oy, rect.w, rect.h);

      const pose = DEMO ? at(framesRef.current, reel.currentTime) : liveRef.current;
      const userPx: Pose = pose ? pose.map((p) => ({ x: rect.ox + p.x * rect.w, y: rect.oy + p.y * rect.h, visibility: p.visibility })) : [];
      const pts: Pt[] = userPx.map((p) => (visible(p) ? [p.x, p.y] : null));

      const refPose = at(framesRef.current, reel.currentTime);
      if (refPose) {
        const ghost = userPx.length ? ghostMapper(userPx, refPose, arRef.current) : null;
        if (ghost) {
          const gpts: Pt[] = refPose.map((p) => (visible(p) ? ghost(p) : null));
          const shoulder = userPx[IDX.LSH] && userPx[IDX.RSH] ? Math.hypot(userPx[IDX.LSH].x - userPx[IDX.RSH].x, userPx[IDX.LSH].y - userPx[IDX.RSH].y) : 0;
          stroke(ctx, gpts, REF, 9, 0.95, true);
          head(ctx, gpts[IDX.NOSE], shoulder * 0.34 || 0, REF, 0.95);
        }
      }

      if (pose) {
        const shoulder = userPx[IDX.LSH] && userPx[IDX.RSH] ? Math.hypot(userPx[IDX.LSH].x - userPx[IDX.RSH].x, userPx[IDX.LSH].y - userPx[IDX.RSH].y) : 0;
        stroke(ctx, pts, YOU, 7, 0.9);
        head(ctx, pts[IDX.NOSE], shoulder * 0.34 || 0, YOU, 0.9);
      }
      ctx.restore();

      // Score: both poses measured in their own square-pixel space, so aspect can't skew angles.
      const ar = arRef.current;
      const refPx = refPose?.map((p) => ({ x: p.x * ar, y: p.y, visibility: p.visibility })) ?? null;
      const s = similarity(userPx, refPx);
      scoreEma.current = s == null ? null : scoreEma.current == null ? s : scoreEma.current * 0.85 + s * 0.15;
      if (scoreRef.current) scoreRef.current.textContent = scoreEma.current == null ? "–" : String(Math.round(scoreEma.current));
      if (gateFillRef.current) gateFillRef.current.style.width = `${scoreEma.current ?? 0}%`;

      const steps = stepsRef.current;
      if (!doneRef.current && steps.length > 1) {
        const i = stepRef.current;
        if (gateRef.current) {
          holdRef.current = s != null && s >= GATE ? holdRef.current + dt : 0;
          if (holdRef.current >= HOLD) {
            holdRef.current = 0;
            gateRef.current = false;
            reel.currentTime = steps[i];
            reel.play().catch(() => {});
            setStep({ step: i, gate: false, finished: false });
          }
        } else if (!reel.paused && reel.currentTime >= steps[i + 1] - 0.04) {
          reel.pause();
          holdRef.current = 0;
          if (i + 1 >= steps.length - 1) {
            doneRef.current = true;
            setStep({ step: i, gate: false, finished: true });
          } else {
            stepRef.current = i + 1;
            gateRef.current = true;
            reel.currentTime = steps[i + 1];
            setStep({ step: i + 1, gate: true, finished: false });
          }
        }
      }

      const fullBody = !!(userPx[IDX.LHIP] && visible(userPx[IDX.LHIP]) && userPx[IDX.RAN] && visible(userPx[IDX.RAN]) && userPx[IDX.LAN] && visible(userPx[IDX.LAN]));
      if (fullBody) seenPoseAt.current = ts;
      if (hintRef.current) {
        if (DEMO) {
          hintRef.current.style.opacity = "0";
        } else {
          const stuck = ts - seenPoseAt.current > 1200;
          hintRef.current.style.opacity = stuck ? "1" : "0";
          hintRef.current.textContent = "Step back so we can see your whole body";
        }
      }
    };

    rafRef.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafRef.current);
  }, [started]);

  useEffect(() => {
    if (reelRef.current) reelRef.current.playbackRate = speed;
  }, [speed]);

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const again = () => {
    reelRef.current?.pause();
    setStarted(false);
    scoreEma.current = null;
    scoreRef.current && (scoreRef.current.textContent = "–");
    setPhase("upload");
  };

  const total = stepsRef.current.length - 1;

  return (
    <div className="app">
      <header>
        <h1>Dance Mirror</h1>
        <p>Drop a dance reel. It's cut into steps — each one plays only once you're standing in its first pose.</p>
      </header>

      <video ref={reelRef} className={phase === "ready" ? "pip" : "pip off"} playsInline />
      <video ref={camRef} className="off" playsInline muted />

      {phase === "upload" && (
        <>
          <label className="drop">
            <input type="file" accept="video/*" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
            <strong>Choose a reel</strong>
            <span>One dancer · full body · one shot · up to {MAX_S}s</span>
          </label>
          <form className="or" onSubmit={fromLink}>
            <span className="muted">or paste a link</span>
            <input
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://www.instagram.com/reel/…"
              spellCheck={false}
            />
            <button disabled={fetching || !link.trim()}>{fetching ? "Fetching…" : "Load"}</button>
            {linkErr && <p className="err">{linkErr}</p>}
          </form>        </>
      )}

      {phase === "analyzing" && (
        <div className="panel">
          <strong>Reading the skeleton…</strong>
          <div className="bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <span className="muted">{Math.round(progress * 100)}%</span>
        </div>
      )}

      {phase === "ready" && (
        <>
          <div className="stage">
            <canvas ref={canvasRef} width={W} height={H} />
            <div className="hud">
              <span className="score" ref={scoreRef} title="Similarity, 0–100">–</span>
              {total > 0 && (
                <span className="step">
                  Step {String(step + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
                  {gate ? " · get into position" : finished ? "" : " · follow"}
                </span>
              )}
            </div>
            <div className={`gatebar ${gate ? "" : "off"}`}>
              <i ref={gateFillRef} />
              <b style={{ left: `${GATE}%` }} />
            </div>
            <div className="hint" ref={hintRef} />
            {!started && (
              <button className="gate" onClick={start}>
                Start camera + music
                <small>You'll appear mirrored, like a studio.</small>
              </button>
            )}
            {started && finished && (
              <div className="gate">
                <div className="done">
                  <strong>That's the reel.</strong>
                  <span>{total} steps, start to finish.</span>
                  <div className="done-actions">
                    <button onClick={restart}>Run it again</button>
                    <button onClick={again} className="ghost">New reel</button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="controls">
            {[0.5, 0.75, 1].map((s) => (
              <button key={s} onClick={() => setSpeed(s)} className={speed === s ? "on" : ""}>{s}×</button>
            ))}
            <button onClick={skip} disabled={!started || finished}>Skip step</button>
            <button onClick={() => setMirror((m) => !m)} className={mirror ? "on" : ""}>Mirror</button>
            <button onClick={again} className="ghost">New reel</button>
            <span className="legend"><i style={{ background: REF }} />reel&nbsp;&nbsp;<i style={{ background: YOU }} />you</span>
          </div>
        </>
      )}

      {phase === "error" && (
        <div className="panel">
          <strong>Can't use that one</strong>
          <p>{note}</p>
          <button onClick={again}>Try another reel</button>
        </div>
      )}
    </div>
  );
}
