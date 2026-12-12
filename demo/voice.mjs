// Narration and captions for the demo video.
//
//   node demo/voice.mjs
//
// Reads demo/.env.demo (gitignored, never commit it):
//   ASSEMBLYAI_API_KEY=...        voice AND captions (ASSEMBLYAI_VOICE_ID, default aai-gregorio)
//   ELEVENLABS_API_KEY=...        or   OPENAI_API_KEY=...   (set TTS_PROVIDER=elevenlabs|openai to use them;
//                                      no key at all: a built-in macOS voice,
//                                      MAC_VOICE=Samantha, MAC_VOICE_RATE=178)
//   ELEVENLABS_VOICE_ID=...       (optional)  OPENAI_TTS_VOICE=... (optional)
//   ELEVENLABS_MODEL=...          (optional)  OPENAI_TTS_MODEL=... (optional)
//   ASSEMBLYAI_API_KEY=...        captions with word timings
//
// For each scene in demo/script.json it writes demo/assets/vo/<scene>.mp3, then
// joins them into demo/assets/vo/narration.mp3 with the scene gaps, sends that
// one file to AssemblyAI, and saves word timings to demo/assets/captions.json
// and the scene timings to demo/assets/timeline.json.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, ".env.demo");
if (!existsSync(envFile)) throw new Error("Create demo/.env.demo with your TTS key and ASSEMBLYAI_API_KEY (see the top of this file).");
const env = Object.fromEntries(
  readFileSync(envFile, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const script = JSON.parse(readFileSync(path.join(here, "script.json"), "utf8"));
const voDir = path.join(here, "assets", "vo");
mkdirSync(voDir, { recursive: true });

async function speak(text) {
  // AssemblyAI text-to-speech: the default when its key is set, unless TTS_PROVIDER says otherwise.
  const provider = (env.TTS_PROVIDER || (env.ASSEMBLYAI_API_KEY ? "assemblyai" : "")).toLowerCase();
  if (provider === "assemblyai" && env.ASSEMBLYAI_API_KEY) {
    const r = await fetch(`https://tts.${env.ASSEMBLYAI_REGION === "eu" ? "eu" : "us"}.assemblyai.com/v1/speech`, {
      method: "POST",
      headers: { Authorization: env.ASSEMBLYAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        voice_id: env.ASSEMBLYAI_VOICE_ID || "aai-gregorio",
        model_id: env.ASSEMBLYAI_TTS_MODEL || "assemblyai-tts-1-1",
        language: "english",
        encoding: "mp3",
        sample_rate: 44100,
        bit_rate: 128000,
        stream: false,
      }),
    });
    if (!r.ok) throw new Error(`AssemblyAI TTS answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return Buffer.from(await r.arrayBuffer());
  }
  if (env.ELEVENLABS_API_KEY) {
    const voice = env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: env.ELEVENLABS_MODEL || "eleven_multilingual_v2", voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.2 } }),
    });
    if (!r.ok) throw new Error(`ElevenLabs answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return Buffer.from(await r.arrayBuffer());
  }
  if (env.OPENAI_API_KEY) {
    const r = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
        voice: env.OPENAI_TTS_VOICE || "alloy",
        input: text,
        response_format: "mp3",
        instructions: "Confident, warm product-launch narrator. Unhurried, clear, a little excited.",
      }),
    });
    if (!r.ok) throw new Error(`OpenAI TTS answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return Buffer.from(await r.arrayBuffer());
  }
  // No TTS key: a built-in macOS voice, rendered locally and converted to mp3.
  const tmp = path.join(voDir, `_say-${process.pid}.aiff`);
  const mp3 = path.join(voDir, `_say-${process.pid}.mp3`);
  execFileSync("say", ["-v", env.MAC_VOICE || "Samantha", "-r", env.MAC_VOICE_RATE || "178", "-o", tmp, text]);
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", tmp, "-af", "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "44100", "-c:a", "libmp3lame", "-q:a", "2", mp3]);
  const out = readFileSync(mp3);
  execFileSync("rm", ["-f", tmp, mp3]);
  return out;
}

const duration = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }).trim());

// 1. One clip per scene.
const timeline = [];
let t = 0;
for (const scene of script.scenes) {
  const file = path.join(voDir, `${scene.id}.mp3`);
  if (!existsSync(file) || process.argv.includes("--force")) {
    process.stdout.write(`voice: ${scene.id}… `);
    writeFileSync(file, await speak(scene.narration));
    console.log("done");
  }
  const speech = duration(file);
  const lead = scene.lead ?? 0.4;
  const length = Math.max(scene.min ?? 0, lead + speech + (scene.tail ?? 0.6));
  timeline.push({ id: scene.id, start: t, length, voiceStart: t + lead, voice: speech });
  t += length;
}
writeFileSync(path.join(here, "assets", "timeline.json"), JSON.stringify({ total: t, scenes: timeline }, null, 2));

// 2. One narration track, each clip at its scene's voice start.
const inputs = timeline.flatMap((s) => ["-i", path.join(voDir, `${s.id}.mp3`)]);
const delays = timeline.map((s, i) => `[${i}:a]adelay=${Math.round(s.voiceStart * 1000)}|${Math.round(s.voiceStart * 1000)}[a${i}]`).join(";");
const mix = `${delays};${timeline.map((_, i) => `[a${i}]`).join("")}amix=inputs=${timeline.length}:normalize=0,apad=whole_dur=${t.toFixed(3)}[out]`;
const narration = path.join(voDir, "narration.mp3");
execFileSync("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", mix, "-map", "[out]", "-t", t.toFixed(3), "-c:a", "libmp3lame", "-q:a", "2", narration]);
console.log(`narration: ${t.toFixed(1)}s`);

// 3. Word timings from AssemblyAI, for captions.
if (!env.ASSEMBLYAI_API_KEY) {
  console.log("No ASSEMBLYAI_API_KEY: captions fall back to the script, spread over each scene.");
  process.exit(0);
}
const aai = (p, init = {}) => fetch(`https://api.assemblyai.com/v2${p}`, { ...init, headers: { authorization: env.ASSEMBLYAI_API_KEY, ...(init.headers ?? {}) } });
const up = await aai("/upload", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: readFileSync(narration) });
if (!up.ok) throw new Error(`AssemblyAI upload answered ${up.status}`);
const { upload_url } = await up.json();
const job = await aai("/transcript", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ audio_url: upload_url, punctuate: true, format_text: true, word_boost: script.vocabulary ?? [], boost_param: "high" }),
});
if (!job.ok) throw new Error(`AssemblyAI transcript answered ${job.status}`);
let { id, status } = await job.json();
let result;
while (status !== "completed") {
  await new Promise((r) => setTimeout(r, 2000));
  result = await (await aai(`/transcript/${id}`)).json();
  status = result.status;
  if (status === "error") throw new Error(`AssemblyAI failed: ${result.error}`);
}
// Fix known mishearings from script.json, and drop a word the transcript doubled ("or or").
const fixes = script.captionFixes ?? {};
const key = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = [];
for (const w of result.words) {
  const m = /^(\W*)(.*?)(\W*)$/.exec(w.text);
  const text = fixes[key(w.text)] ? `${m[1]}${fixes[key(w.text)]}${m[3]}` : w.text;
  const prev = words.at(-1);
  if (prev && key(prev.text) === key(text) && !/[.,!?:;]$/.test(prev.text)) { prev.end = w.end / 1000; continue; }
  words.push({ text, start: w.start / 1000, end: w.end / 1000 });
}
writeFileSync(path.join(here, "assets", "captions.json"), JSON.stringify({ words }, null, 2));
console.log(`captions: ${words.length} words from AssemblyAI`);
