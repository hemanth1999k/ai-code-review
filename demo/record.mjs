// Records real screen footage of the app and of GitHub for the demo video.
//
//   node demo/record.mjs login        opens a Chrome window with a throwaway profile:
//                                     sign in to GitHub and to the app, then close it
//   node demo/record.mjs check        says whether both sign-ins work
//   node demo/record.mjs app          records the app: paste the PR link, Deep, Review and post,
//                                     the wait, the result (a REAL review: costs model usage)
//   node demo/record.mjs github       records the pull request on GitHub: conversation and files
//   node demo/record.mjs forget       deletes the throwaway profile (and its sign-ins)
//
// Footage goes to demo/assets/clips/<name>.mp4 (2560x1440, every frame a keyframe so the
// video page can seek it exactly) with <name>.json holding the moments worth cutting on.
// The profile lives in RECORDER_PROFILE (default: the session scratchpad), never in the repo.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROFILE = process.env.RECORDER_PROFILE || path.join(os.tmpdir(), "ai-code-review-recorder-profile");
const APP = process.env.APP_URL || "http://localhost:3000";
const REPO = process.env.DEMO_REPO || "hemanth1999k/ai-code-review-demo";
const PR = process.env.DEMO_PR || "1";
const PR_URL = `https://github.com/${REPO}/pull/${PR}`;
const clipsDir = path.join(here, "assets", "clips");
mkdirSync(clipsDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const W = 1920;
const H = 1080;
const DSF = 4 / 3; // 2560x1440 frames: sharp enough to zoom in on.

async function open({ headless }) {
  return chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    headless,
    viewport: headless ? { width: W, height: H } : null,
    deviceScaleFactor: headless ? DSF : undefined,
    colorScheme: "light",
    args: headless ? [] : ["--window-size=1400,950"],
  });
}

// A visible cursor and click ripple, since a recording has no system cursor.
const CURSOR = () => {
  const install = () => {
    if (document.getElementById("__cursor")) return;
    const c = document.createElement("div");
    c.id = "__cursor";
    c.style.cssText = "position:fixed;z-index:2147483647;left:-40px;top:-40px;width:26px;height:26px;pointer-events:none;transition:transform .12s;transform-origin:2px 2px";
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.5 16 L12 24 L15.5 22.5 L12 15 L19.5 15 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = `${e.clientX - 2}px`; c.style.top = `${e.clientY - 2}px`; }, true);
    addEventListener("mousedown", (e) => {
      c.style.transform = "scale(.85)";
      const r = document.createElement("div");
      r.style.cssText = `position:fixed;z-index:2147483646;left:${e.clientX - 18}px;top:${e.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(124,156,255,.35);pointer-events:none;transition:all .45s ease-out`;
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = "scale(2.2)"; r.style.opacity = "0"; });
      setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener("mouseup", () => { c.style.transform = "scale(1)"; }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", install);
  else install();
};

/** Records a page with the DevTools screencast, at up to 30 frames a second. */
async function recorder(context, page, name) {
  const dir = path.join(clipsDir, `${name}-frames`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cdp = await context.newCDPSession(page);
  const frames = [];
  const marks = {};
  let last = -1;
  let t0 = null;
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    const t = metadata.timestamp;
    if (t0 === null) t0 = t;
    if (t - last < 1 / 30) return;
    last = t;
    const file = path.join(dir, `${String(frames.length).padStart(6, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, t: t - t0 });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: Math.round(W * DSF), maxHeight: Math.round(H * DSF), everyNthFrame: 1 });
  const started = Date.now();
  return {
    mark: (key) => { marks[key] = (Date.now() - started) / 1000; console.log(`  mark ${key} @ ${marks[key].toFixed(1)}s`); },
    async stop() {
      await sleep(400);
      await cdp.send("Page.stopScreencast").catch(() => {});
      if (frames.length < 2) throw new Error("No frames were captured.");
      // Frames arrive only when the page changes: each is held until the next.
      const list = frames.map((f, i) => `file '${f.file.replace(/'/g, "'\\''")}'\nduration ${Math.max(1 / 30, (frames[i + 1]?.t ?? f.t + 0.5) - f.t).toFixed(4)}`).join("\n");
      const listFile = path.join(dir, "list.txt");
      writeFileSync(listFile, `${list}\nfile '${frames.at(-1).file.replace(/'/g, "'\\''")}'\n`);
      const out = path.join(clipsDir, `${name}.mp4`);
      execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", `fps=30,scale=${Math.round(W * DSF)}:${Math.round(H * DSF)}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-g", "1", "-movflags", "+faststart", out]);
      // Marks are on the wall clock; the clip starts at the first frame.
      const offset = (frames[0] ? 0 : 0);
      const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], { encoding: "utf8" }).trim());
      writeFileSync(path.join(clipsDir, `${name}.json`), JSON.stringify({ duration, marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, Math.max(0, v - offset)])) }, null, 2));
      rmSync(dir, { recursive: true, force: true });
      console.log(`${out} · ${duration.toFixed(1)}s · ${frames.length} frames`);
    },
  };
}

// Human-paced input -----------------------------------------------------------
let mouse = { x: W / 2, y: H / 2 };
async function moveTo(page, locator, { dx = 0.5, dy = 0.5, ms = 700 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  if (!b) throw new Error("Element has no box.");
  const to = { x: b.x + b.width * dx, y: b.y + b.height * dy };
  const steps = Math.max(10, Math.round(ms / 16));
  for (let i = 1; i <= steps; i += 1) {
    const p = i / steps;
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    await page.mouse.move(mouse.x + (to.x - mouse.x) * e, mouse.y + (to.y - mouse.y) * e);
    await sleep(16);
  }
  mouse = to;
}
async function click(page, locator, opts) {
  await moveTo(page, locator, opts);
  await sleep(180);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
}
async function scrollBy(page, px, ms) {
  const steps = Math.max(1, Math.round(ms / 16));
  for (let i = 0; i < steps; i += 1) {
    await page.mouse.wheel(0, px / steps);
    await sleep(16);
  }
}
/** Scrolls smoothly until the locator's top sits about `top` px from the top of the window. */
async function scrollTo(page, locator, { top = 180, speed = 900 } = {}) {
  const b = await locator.first().boundingBox();
  if (!b) return;
  const dist = b.y - top;
  await scrollBy(page, dist, Math.min(4000, Math.max(500, (Math.abs(dist) / speed) * 1000)));
}

// Commands ---------------------------------------------------------------------
const cmd = process.argv[2];

if (cmd === "login") {
  const ctx = await open({ headless: false });
  const [first] = ctx.pages();
  await first.goto("https://github.com/login");
  const app = await ctx.newPage();
  await app.goto(`${APP}/login`);
  console.log("Sign in to GitHub in the first tab and to the app in the second, then close the window.");
  await new Promise((r) => ctx.on("close", r));
  console.log("Window closed.");
} else if (cmd === "check") {
  const ctx = await open({ headless: true });
  const page = await ctx.newPage();
  await page.goto(PR_URL);
  const gh = (await page.title()).includes("Pull Request") || (await page.locator("text=Add invoice PDF download").count()) > 0;
  await page.goto(APP);
  const app = !page.url().includes("/login");
  console.log(JSON.stringify({ github: gh, app }));
  await ctx.close();
} else if (cmd === "app") {
  const ctx = await open({ headless: true });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  await page.goto(APP);
  await page.waitForLoadState("networkidle");
  if (page.url().includes("/login")) throw new Error("The app is signed out in the recorder: run `node demo/record.mjs login` first.");
  await page.waitForSelector("text=Claude", { timeout: 15_000 });
  const rec = await recorder(ctx, page, "app");
  await sleep(1500);
  const input = page.locator("#pr-url");
  await click(page, input, { dx: 0.15 });
  await page.keyboard.type(PR_URL, { delay: 38 });
  await sleep(600);
  rec.mark("typed");
  await click(page, page.getByRole("switch", { name: "Deep review" }), {});
  await sleep(900);
  rec.mark("deep");
  await click(page, page.getByRole("button", { name: "Review and post" }), {});
  rec.mark("submitted");
  await page.waitForSelector("text=Posted to the pull request", { timeout: 15 * 60_000 });
  rec.mark("done");
  await sleep(1200);
  await scrollTo(page, page.getByText("Review team", { exact: true }), { top: 120, speed: 500 });
  rec.mark("team");
  await sleep(3500);
  await scrollTo(page, page.getByText(/Inline comments/), { top: 120, speed: 500 });
  rec.mark("inline");
  await sleep(2500);
  await scrollBy(page, 900, 3500);
  await sleep(1500);
  await rec.stop();
  await ctx.close();
} else if (cmd === "github") {
  const ctx = await open({ headless: true });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();

  // Conversation: the pull request, then the bot's summary.
  await page.goto(PR_URL, { waitUntil: "load" });
  await page.waitForSelector("text=Add invoice PDF download", { timeout: 30_000 }).catch(() => {});
  await sleep(2500);
  if (!(await page.locator("text=Add invoice PDF download").count())) throw new Error("GitHub is signed out in the recorder: run `node demo/record.mjs login` first.");
  let rec = await recorder(ctx, page, "gh-conversation");
  await sleep(2000);
  await scrollTo(page, page.getByText("AI Code Review: ", { exact: false }), { top: 110, speed: 600 });
  rec.mark("summary");
  await sleep(3000);
  await scrollTo(page, page.locator("strong", { hasText: "Issues" }), { top: 110, speed: 500 });
  rec.mark("issues");
  await sleep(3500);
  await scrollTo(page, page.locator("strong", { hasText: "Review team" }), { top: 110, speed: 500 });
  rec.mark("team");
  await sleep(3500);
  const replied = page.getByText(/earlier issue.*replies/);
  if (await replied.count()) {
    await scrollTo(page, replied, { top: 300, speed: 400 });
    rec.mark("memory-note");
    await sleep(3000);
  }
  await scrollTo(page, page.getByText(/asked by/), { top: 420, speed: 500 });
  rec.mark("cost");
  await sleep(3000);
  await rec.stop();

  // Files changed: each inline comment on its line.
  await page.goto(`${PR_URL}/files`, { waitUntil: "load" });
  await page.waitForSelector('[class*="commentIndicatorContainer"]', { timeout: 30_000 }).catch(() => {});
  await sleep(1500);
  rec = await recorder(ctx, page, "gh-files");
  await sleep(1500);
  // The bot's findings, in the order GitHub lists files, titled as this run worded them.
  const posted = JSON.parse(execFileSync("gh", ["api", `repos/${REPO}/pulls/${PR}/comments`], { encoding: "utf8" }))
    .filter((c) => !c.in_reply_to_id && /ai-code-review:finding/.test(c.body))
    .map((c) => ({ path: c.path, title: (/\n\n\*\*(.+?)\*\*/.exec(c.body)?.[1] ?? "").slice(0, 40), replied: false, id: c.id }));
  const replies = JSON.parse(execFileSync("gh", ["api", `repos/${REPO}/pulls/${PR}/comments`], { encoding: "utf8" })).filter((c) => c.in_reply_to_id);
  for (const p of posted) p.replied = replies.some((r) => r.in_reply_to_id === p.id);
  posted.sort((a, b) => a.path.localeCompare(b.path));
  writeFileSync(path.join(clipsDir, "gh-files.order.json"), JSON.stringify(posted, null, 2));
  // GitHub's "Changes" view folds each thread into an avatar marker on its line: click it open.
  const markers = page.locator('[class*="commentIndicatorContainer"] img[data-testid="github-avatar"]');
  // Where each marker sits on the page, with every thread folded. Threads are
  // folded again after viewing, so these positions hold for the whole take.
  const spots = await markers.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + scrollY + r.height / 2 }; }));
  console.log(`  ${spots.length} comment markers`);
  const scrollY = () => page.evaluate(() => scrollY);
  const goTo = async (pageY, ms) => { await scrollBy(page, pageY - (await scrollY()) - 300, ms); await sleep(350); return pageY - (await scrollY()); };
  const clickAt = async (x, y, ms) => {
    const steps = Math.max(10, Math.round(ms / 16));
    const from = { ...mouse };
    for (let k = 1; k <= steps; k += 1) { const q = k / steps; const e = q < .5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2; await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e); await sleep(16); }
    mouse = { x, y };
    await sleep(160); await page.mouse.down(); await sleep(90); await page.mouse.up();
  };
  for (let i = 0; i < spots.length; i += 1) {
    const vy = await goTo(spots[i].y, 1300);
    await clickAt(spots[i].x, vy, 650);
    rec.mark(`finding${i + 1}`);
    await sleep(1200);
    await scrollBy(page, 260, 1400);
    await sleep(3000);
    if (posted[i]?.replied) {
      // The team's reply under this finding, in the middle of the screen.
      await scrollBy(page, 420, 1600);
      rec.mark("reply");
      await sleep(4500);
    }
    // Fold it again so the layout below is back where it was.
    const back = await goTo(spots[i].y, 900);
    await clickAt(spots[i].x, back, 450);
    await sleep(700);
  }
  await sleep(800);
  await rec.stop();
  await ctx.close();
} else if (cmd === "forget") {
  rmSync(PROFILE, { recursive: true, force: true });
  console.log(`Deleted ${PROFILE}`);
} else {
  console.log("usage: node demo/record.mjs login | check | app | github | forget");
}
