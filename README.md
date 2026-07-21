# CutPilot AI

**Talk to your footage. Ship the cut.**

CutPilot is an AI-native browser video editor. It analyzes raw clips, explains which footage is useful, generates an executable first cut, applies conversational edits as validated operations, supports Undo/Redo, previews source trims, and renders the result locally to WebM.

Director Mode adds an explainable planning step before the cut: choose a video type, style, and target duration to produce Hook, Story, Proof / Feature, and CTA sections with selected source ranges and reasons. The approved structure is then converted through the same validated EDL operation engine as every other edit.

The application is a working MVP rather than a production replacement for Premiere or Resolve. It runs without an API key in clearly labeled deterministic Demo Mode; live mode uses GPT-5.6 through the server-side OpenAI Responses API.

## Run locally

Requires Node.js 20 or newer. There are no runtime npm dependencies, so installation is not required.

```bash
npm start
```

Open `http://localhost:3000`.

To enable live GPT-5.6:

```powershell
$env:OPENAI_API_KEY="YOUR_KEY"
$env:OPENAI_MODEL="gpt-5.6" # optional override
npm start
```

The API key remains in the Node process and is never sent to browser JavaScript.

## Golden demo

1. Click **Load demo footage**. Four clips are loaded and analyzed.
2. Review **AI Decisions**. The product, presenter, and feature clips are available; the bad take is explicitly skipped with reasoning.
3. Use this brief:

   > Create a punchy 10-second product launch video. Remove bad takes. Open with the strongest product shot. Add 'Meet Aurora' at the start. End with 'Hydrate smarter'.

4. Click **Generate first cut**. The structured plan becomes validated `add_clip` operations and populates the timeline.
5. Enter `Make the second clip one second shorter.` The chat applies one validated `trim_clip` operation and displays its operation ID.
6. Click **Undo**, then **Redo**. Only that trim changes.
7. Preview the timeline, then export a local WebM. Fade and dip transitions are drawn into the rendered frames.

Demo Mode uses deterministic filename-based clip analysis, planning, search, and a small command parser. The mode badge makes this explicit. With an API key, analysis, planning, and chat editing use real GPT results; the live first cut is not replaced by the demo plan.

Optional Director Mode flow: after loading footage, select the format, style, and duration, then click **Build Director Plan**. Review the explainable section structure and skipped footage before clicking **Generate first cut**. Without an API key this is labeled as a deterministic demo fallback; live mode calls GPT-5.6 with a dedicated Director Plan Structured Output schema.

## Architecture

```text
Browser SPA
├── media ingestion + Canvas frame sampling
├── AI Decisions presentation
├── operation-based EDL engine
│   ├── validation against source durations
│   ├── immutable operation application
│   └── shared Undo/Redo history
├── timeline UI + sequential preview
└── Canvas capture + MediaRecorder WebM renderer
        │
        ▼
Dependency-free Node HTTP server
├── static application and sample media
├── POST /api/analyze-clip
├── POST /api/director-plan
├── POST /api/generate-plan
├── POST /api/chat-edit
├── POST /api/search-media
└── server-side AI-operation validation
        │
        ▼
OpenAI Responses API + Structured Outputs
```

The main domain modules are:

- `public/lib/edl-engine.js`: operation creation, validation, immutable execution, timeline validation, and duration calculation.
- `public/lib/history.js`: atomic edit history with Undo/Redo.
- `public/lib/editor.js`: playhead helpers and the deterministic Demo Mode command parser.
- `public/lib/render-utils.js`: Canvas drawing and transition-compositing calculations.
- `public/app.js`: browser orchestration, DOM rendering, media handling, preview, and export.
- `server.mjs`: HTTP routes, OpenAI calls, schemas, deterministic fallbacks, and server-side operation validation.

## EDL operation architecture

Every edit carries a stable `operationId`. Timeline clips retain stable `id` values across trim, move, text, and transition edits.

Supported operations:

- `add_clip`
- `remove_clip`
- `trim_clip`
- `move_clip`
- `set_transition`
- `set_text`

Before execution, the engine rejects unknown operation types, duplicate operation IDs, unknown clip/source IDs, duplicate clip IDs, unsupported transitions, invalid indices, non-finite timestamps, zero-duration sources, and impossible trim ranges. Operations are applied to copies, so rejected operations cannot partially mutate the active timeline.

Manual edits and AI edits both pass through the same executor and history. Undo and Redo restore exact timeline snapshots without regenerating unrelated state.

## GPT-5.6 usage

GPT-5.6 is used in three bounded places:

1. **Visual clip understanding:** the browser sends three sampled JPEG frames plus clip metadata. Structured output describes content, tags, energy, quality, recommended use, skip reasoning, and confidence.
2. **First-cut planning:** the creative brief and analyzed media catalog produce a structured EDL. The server clamps source ranges and removes unknown sources before the browser converts the plan into validated operations.
3. **Conversational editing:** the command, current stable clip IDs, and media catalog produce the smallest structured operation set—not a replacement timeline. The server validates the entire operation batch, and the browser independently validates it again before applying it.

Director Mode is a fourth optional use: GPT receives the requested video type, style, target duration, and existing analyzed catalog, then returns schema-valid sections and skipped-footage explanations. It does not write editor state directly; first-cut generation converts the approved plan into validated `add_clip` operations.

## Clip-analysis and first-cut flow

```text
video file → metadata validation → thumbnail + sampled frames
→ GPT structured clip analysis (or labeled demo fallback)
→ AI Decisions panel
→ brief + analyzed catalog → structured plan
→ safe source-range normalization → add_clip operations
→ validated timeline
```

Frame capture failures do not discard otherwise playable footage; the UI reports analysis as unavailable. Broken, unsupported, zero-duration, and metadata-timeout files are rejected with actionable messages.

## Conversational edit flow

```text
command + current stable clip IDs
→ GPT Structured Output operation batch
→ server validation
→ client validation
→ atomic history entry
→ timeline render
→ Undo / Redo
```

Demo Mode recognizes remove-first/second/third/last, shorten-first/second/third/last, and opening-text commands and emits the same operation objects used by live AI.

## Rendering architecture

Export remains local to the browser:

1. Each source is loaded and sought to its trim-in point.
2. Frames are drawn to a fixed 960×540 Canvas at a 30 FPS capture rate.
3. Text overlays are drawn into Canvas frames.
4. `fade` transitions composite the prior clip's final frame over the entering clip for 450 ms; `dip` fades up from black.
5. Canvas video and captured media-element audio are recorded with `MediaRecorder` to VP9/VP8 WebM where supported.

Rendering validates the timeline first, reports missing sources and media failures, supports cancellation, and never downloads a cancelled partial render.

## Tests

```bash
npm test
```

The suite covers timeline normalization and playhead helpers; all six EDL operations; stable IDs; invalid trims, transitions, sources, clips, indices, and operation IDs; duration integrity; empty timelines; Undo/Redo; redo invalidation; and server acceptance/rejection of GPT operation batches.

## Current limitations

- Visual analysis samples frames only; there is no transcription or speaker-aware editing.
- Export is WebM, fixed at 960×540, and runs approximately in real time.
- Fade export composites the previous final frame rather than overlapping two moving video streams; audio is not crossfaded.
- `dip` is a short fade from black on clip entry.
- Source files stay in browser memory for the session. Timeline metadata is snapshotted to `localStorage`, but local files cannot be silently reopened after restart.
- Static video serving does not implement byte-range responses and is intended for the tiny bundled demo assets.
- The Node server has no accounts, project database, jobs, rate limiting, or production render workers.
- Browser export depends on Chromium-compatible `MediaRecorder` and `captureStream` support.

Likely production steps are transcription/subtitles, waveform and audio tracks, proxy generation and object storage, moving-video/audio crossfades, background FFmpeg or Remotion rendering, persistent projects, and collaborative review.

## License

MIT. This repository is an original implementation and does not copy Tailored Labs code, branding, assets, or repository structure.
