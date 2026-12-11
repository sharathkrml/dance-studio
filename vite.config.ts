import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const run = promisify(execFile);

/**
 * Dev-only reel import: Instagram won't serve a reel to a browser or a plain fetch
 * (no og:video, no CORS, login wall), so the dev server pulls it with yt-dlp and
 * hands the browser the bytes. A static deploy has nowhere to run this.
 */
function reelApi(): Plugin {
  return {
    name: "reel-api",
    configureServer(server) {
      server.middlewares.use("/api/reel", async (req, res) => {
        const reply = (code: number, msg: string) => {
          if (res.writableEnded) return;
          res.statusCode = code;
          res.setHeader("Content-Type", "text/plain");
          res.end(msg);
        };
        const link = new URL(req.url ?? "", "http://localhost").searchParams.get("url") ?? "";
        // Any instagram.com path: /reel/, /reels/, /p/, /tv/, and the /share/ links the
        // app hands out. yt-dlp decides what it is; we only reject the wrong site.
        if (!/^https?:\/\/(www\.)?instagram\.com\/\S+/.test(link)) {
          return reply(400, "That isn't an Instagram link.");
        }

        const dir = await mkdtemp(join(tmpdir(), "reel-"));
        try {
          await run(
            "yt-dlp",
            ["--no-playlist", "--no-warnings", "-S", "ext:mp4:m4a", "--merge-output-format", "mp4",
             "-o", join(dir, "reel.%(ext)s"), link],
            { timeout: 90_000, maxBuffer: 1024 * 1024 },
          );
          const file = (await readdir(dir)).find((f) => f.startsWith("reel."));
          if (!file) throw new Error("nothing downloaded");
          const buf = await readFile(join(dir, file));
          res.setHeader("Content-Type", "video/mp4");
          res.setHeader("Content-Length", String(buf.length));
          res.end(buf);
        } catch {
          reply(502, "That reel couldn't be fetched — it may be private, or Instagram refused it. Save the reel and drop the file instead.");
        } finally {
          rm(dir, { recursive: true, force: true }).catch(() => {});
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), reelApi()],
  server: { port: 5173, host: true },
});
