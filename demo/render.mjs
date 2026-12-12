// Renders demo/video/index.html to demo/out/ai-code-review-demo.mp4, frame by
// frame, with your installed Chrome (playwright-core, no browser download) and
// ffmpeg. Adds demo/assets/vo/narration.mp3 when it exists.
//
//   node demo/render.mjs            full video, 30 fps
//   node demo/render.mjs --still 20 one frame at 20s to demo/out/still-20.png
//   node demo/render.mjs --fps 15   quicker draft
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};
const fps = Number(arg("--fps", 30));
const still = arg("--still", null);
const outDir = path.join(here, "out");
mkdirSync(outDir, { recursive: true });

// A tiny static server for demo/, because pages opened from file:// cannot fetch their data.
const TYPES = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".mp3": "audio/mpeg", ".mp4": "video/mp4" };
const server = http.createServer((req, res) => {
  const p = path.normalize(path.join(here, decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (!p.startsWith(here) || !existsSync(p) || !statSync(p).isFile() || p.includes(`${path.sep}.env`)) {
    res.writeHead(404).end();
    return;
  }
  const type = TYPES[path.extname(p)] ?? "application/octet-stream";
  const size = statSync(p).size;
  // Byte ranges, so the video page can seek inside the footage.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range) {
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Cache-Control": "no-store" });
    createReadStream(p, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": size, "Cache-Control": "no-store" });
  createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.goto(`http://127.0.0.1:${port}/video/${arg("--page", "index.html")}`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 30_000 });
const total = await page.evaluate(() => window.duration);

if (still !== null) {
  await page.evaluate((t) => window.render(t), Number(still));
  const file = path.join(outDir, `still-${still}.png`);
  await page.screenshot({ path: file });
  console.log(file);
  await browser.close();
  server.close();
  process.exit(0);
}

const narration = path.join(here, "assets", "vo", "narration.mp3");
const withAudio = existsSync(narration);
const file = path.join(outDir, "ai-code-review-demo.mp4");
const ff = spawn("ffmpeg", [
  "-y", "-v", "error",
  "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-",
  ...(withAudio ? ["-i", narration] : []),
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
  ...(withAudio ? ["-c:a", "aac", "-b:a", "192k", "-shortest"] : []),
  file,
], { stdio: ["pipe", "inherit", "inherit"] });

const frames = Math.ceil(total * fps);
const started = Date.now();
for (let i = 0; i < frames; i += 1) {
  await page.evaluate((t) => window.render(t), i / fps);
  const png = await page.screenshot({ type: "png" });
  if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once("drain", r));
  if (i % fps === 0) {
    const secs = (Date.now() - started) / 1000;
    process.stdout.write(`\rframe ${i}/${frames} (${Math.round(secs)}s)`);
    // Progress for anyone watching: frames done, total, seconds so far, estimated seconds left.
    writeFileSync(path.join(outDir, "progress.json"), JSON.stringify({ frame: i, frames, elapsed: Math.round(secs), eta: i ? Math.round((secs / i) * (frames - i)) : null }));
  }
}
ff.stdin.end();
await new Promise((r, j) => ff.on("close", (code) => (code === 0 ? r() : j(new Error(`ffmpeg exited ${code}`)))));
await browser.close();
server.close();
writeFileSync(path.join(outDir, "progress.json"), JSON.stringify({ frame: frames, frames, elapsed: Math.round((Date.now() - started) / 1000), eta: 0, done: true }));
console.log(`\n${file} · ${total.toFixed(1)}s · ${withAudio ? "with narration" : "silent (no narration yet)"}`);
