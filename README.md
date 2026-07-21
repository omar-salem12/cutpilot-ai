# CutPilot AI

**Talk to your footage. Ship the cut.**

CutPilot is an original AI-native video editing MVP built for a fast, visual hackathon demo. Raw clips become an editable first cut from one natural-language brief. The same project can then be changed through chat, adjusted on a timeline, previewed, searched semantically, and rendered locally to WebM.

> This repository is an original implementation. It does not copy Tailored Labs code, branding, assets, or repository structure.

## What works

- **One-shot first cut** — describe the video you want and generate an executable edit decision list (EDL).
- **GPT-5.6 visual clip understanding** — the browser samples frames from each clip; GPT-5.6 classifies shot content, quality, energy, and editing value.
- **Bad-take filtering** — clips marked as poor/outtakes can be avoided automatically.
- **Chat-to-edit** — natural-language instructions rebuild or modify the cut. Demo mode includes deterministic commands such as `remove the second clip` and `make the second clip 1 second shorter`.
- **AI media search** — search the library semantically using clip analysis.
- **Editable timeline** — reorder clips by drag-and-drop, change trims, transitions, and text overlays.
- **Real preview** — the selected EDL is played against the source clips.
- **Browser-native render** — the timeline is rendered locally to a downloadable WebM using `canvas.captureStream()` + `MediaRecorder`.
- **Private-by-default rendering** — export does not upload the source footage.
- **Built-in demo footage** — the judge can click **Load demo footage** and run the full golden path immediately.
- **Demo Mode** — the product remains runnable without an API key.

## Golden demo

1. Click **Load demo footage**.
2. Wait for the four clips to appear.
3. Keep the default prompt:

   > Create a punchy 10-second launch video. Remove the bad take, open with the strongest product shot, keep the pacing fast, add “Meet Aurora” at the start and end with “Hydrate smarter”.

4. Click **Generate first cut**.
5. Press **Play**.
6. Type `make the second clip 1 second shorter` in Chat-to-edit.
7. Drag clips or change trim/text in the inspector.
8. Click **Export video**.

The demo shows a clear before → after transformation:

```text
4 raw clips, including a bad take
        ↓
visual understanding
        ↓
AI edit decision list
        ↓
editable timeline
        ↓
chat-to-edit
        ↓
real rendered video
```

## Run locally

Requires Node.js 20+.

```bash
npm start
```

Open:

```text
http://localhost:3000
```

There are **no npm runtime dependencies**, so `npm install` is not required.

### Enable live GPT-5.6

PowerShell:

```powershell
$env:OPENAI_API_KEY="YOUR_KEY"
npm start
```

macOS/Linux:

```bash
export OPENAI_API_KEY="YOUR_KEY"
npm start
```

Optional model override:

```bash
OPENAI_MODEL=gpt-5.6 npm start
```

The API key stays server-side. It is never exposed to browser JavaScript.

## Tests

```bash
npm test
```

The test suite covers timeline normalization, duration calculation, playhead mapping, and deterministic chat editing.

## Architecture

```text
Browser
│
├── Video upload / built-in samples
├── Frame sampler (Canvas)
├── Media library + semantic search UI
├── Timeline / trims / transitions / text
├── Sequential preview engine
└── Local WebM renderer (Canvas + MediaRecorder)
        │
        ▼
Node HTTP server
│
├── POST /api/analyze-clip
│     sampled frames → GPT-5.6 vision → structured clip analysis
│
├── POST /api/generate-plan
│     brief + analyzed media → GPT-5.6 → structured EDL
│
├── POST /api/chat-edit
│     command + current EDL → GPT-5.6 → updated EDL
│
└── POST /api/search-media
      query + analysis → semantic ranking
```

The server uses the OpenAI **Responses API** and **Structured Outputs** (`text.format` with JSON Schema) so the model produces executable editor state rather than prose.

## Why this is not just an LLM wrapper

GPT-5.6 does not return a paragraph that the user must interpret. It produces structured editing decisions that the application executes:

```json
{
  "sourceId": "sample-product",
  "start": 0.15,
  "end": 3.2,
  "transition": "cut",
  "textOverlay": "Meet Aurora"
}
```

Those decisions become timeline blocks, preview playback ranges, editable controls, and final rendering instructions.

## Current MVP boundaries

This is a hackathon MVP, not a production replacement for Premiere/Resolve:

- Visual understanding uses sampled video frames; audio transcription is not yet included.
- Browser export is WebM and renders in approximately real time.
- Transitions are represented in the EDL and previewed simply; a production renderer would implement frame-accurate compositing.
- Uploaded source blobs remain in browser memory for the session; project metadata is snapshotted to localStorage, but local files cannot be silently re-opened after browser restart.
- Large production workflows would move proxy generation, transcription, and rendering to background workers/object storage.

## Production evolution

The next high-value steps are:

1. audio transcription + speaker-aware cut selection,
2. timeline patch operations instead of full-plan regeneration,
3. waveform and subtitle tracks,
4. proxy generation + cloud object storage,
5. Remotion/FFmpeg render worker,
6. collaborative projects and shareable review links.

## Hackathon / Codex disclosure

This starter was created in ChatGPT, **not inside a Codex coding session**. Do not claim a Codex `/feedback` session ID for work that did not happen in Codex.

Before submitting to a challenge that requires the majority of core functionality to be built with Codex, open this repository in Codex and have Codex materially extend/refactor/test the core implementation. See `CODEX_BUILD_PLAN.md` for a focused plan that creates genuine Codex-authored core work rather than cosmetic edits.
