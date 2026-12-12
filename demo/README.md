# The demo video

A ~100 second launch video made of **real screen recordings**: the AI Code Review app running a real review, and the real pull request on GitHub with the bot's summary, its comments on each changed line, and a team member's reply being remembered on the next run. Narration and captions come from AssemblyAI (text-to-speech, then speech-to-text for word timings). Built only with open-source tools: `playwright-core` driving your installed Chrome, an HTML page as the compositor, and `ffmpeg`.

## Make it

1. **Sign in once** (a throwaway Chrome profile, outside the repo):
   `node demo/record.mjs login` — sign in to GitHub and to the app (`pnpm dev`, port 3000; set `APP_URL` if yours differs), then quit that Chrome.
   `node demo/record.mjs check` should print `{"github":true,"app":true}`.
2. **Record the app** running a real review (costs model usage, posts to the PR):
   `node demo/record.mjs app` → `assets/clips/app.mp4` + `app.json` (marks: typed, deep, submitted, done, team, inline).
   For the memory story: reply "By design: …" under one finding on the PR, then record the app again (the rerun is the take that's used).
3. **Record GitHub**: `node demo/record.mjs github` → `gh-conversation.mp4` (summary, issues, team, memory note, cost) and `gh-files.mp4` (each comment thread clicked open, the reply).
4. **Pull the real results**: `node demo/fetch-run.mjs hemanth1999k/ai-code-review-demo 1` → `assets/run.json`. Make the numbers in `script.json` match it.
5. **Voice and captions**: `demo/.env.demo` (gitignored) holds `ASSEMBLYAI_API_KEY` (voice `ASSEMBLYAI_VOICE_ID`, default `aai-gregorio`). `node demo/voice.mjs --force`.
6. **Render**: `node demo/render.mjs` → `demo/out/ai-code-review-demo.mp4` (1920×1080, 30 fps). `--still 42` renders one frame for checking.
7. `node demo/record.mjs forget` deletes the throwaway profile and its sign-ins.

`RECORDER_PROFILE` sets where that profile lives (default: the system temp folder).

## How the edit works

`script.json` lists scenes. A scene with a `clip` shows a recording inside a window frame; its `segments` map narration time to clip time (`"from": "done"`, `"to": "team+4"` use the marks), play at 1× unless `"fit"` (shares the time the narration leaves, e.g. the sped-up wait, labelled with a badge), can start exactly on a spoken word (`"cue": "SQL"`), and carry a camera target (`"cam": {"x", "y", "s"}`: point of the page at the centre, zoom). Title cards (hook, intro, close) are drawn in `video/index.html`. `video/slides.html` with `script.slides.json` is the earlier motion-graphics version.

## Files

| File | What |
|---|---|
| `record.mjs` | Screen recordings of the app and GitHub (DevTools screencast, visible cursor, marks) |
| `fetch-run.mjs` | The bot's real comments and summary off the PR, via the GitHub CLI |
| `voice.mjs` | Narration (AssemblyAI TTS; ElevenLabs/OpenAI/macOS also supported) and AssemblyAI word-timed captions |
| `video/index.html` | The compositor: footage, cameras, badges, captions, title cards |
| `render.mjs` | Every frame through Chrome, encoded by ffmpeg with the narration |
| `script.json` | Scenes, narration and edit decisions |
