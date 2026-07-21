# Devpost Draft — CutPilot AI

## Project name
CutPilot AI

## Tagline
**Talk to your footage. Ship the cut.**

## Category
Developer Tools (or Work & Productivity if the final positioning focuses on creator teams)

## Inspiration
Professional video editing starts with a surprisingly expensive task: watching everything. Before a creator can make a great cut, they have to review raw footage, find the useful takes, remove mistakes, decide pacing, build a timeline, add text, and repeatedly preview the result.

We wanted to invert that workflow.

Instead of learning a complex editor before you can express your intent, what if you could give the editor your raw clips and simply describe the video you want?

CutPilot turns that intent into an executable edit decision list — then lets you keep editing by talking naturally.

## What it does

CutPilot AI turns raw clips into an editable first cut from a single prompt.

- samples frames from uploaded footage and uses GPT-5.6 vision to understand shots,
- identifies strong footage and bad takes,
- creates a structured EDL with clip selection, trims, ordering, transitions, and text,
- materializes the EDL as a real draggable timeline,
- supports natural-language editing after generation,
- semantically searches the media library,
- previews the actual source ranges,
- renders the final cut locally to WebM.

The key product idea is **AI decisions become executable editor state, not prose**.

## How it works

```text
Raw footage
  ↓
Browser frame sampling
  ↓
GPT-5.6 multimodal clip analysis
  ↓
Creative brief + media catalog
  ↓
GPT-5.6 Structured Output EDL
  ↓
Editable timeline
  ↓
Chat-to-edit
  ↓
Preview + local render
```

The application uses the OpenAI Responses API and Structured Outputs so GPT-5.6 returns schema-valid editing decisions that the editor can execute directly.

## Built with

- JavaScript / browser media APIs
- Node.js HTTP server
- OpenAI GPT-5.6
- OpenAI Responses API
- Structured Outputs / JSON Schema
- Canvas API
- MediaRecorder / captureStream
- localStorage

No runtime npm dependencies are required.

## What makes it different

Most AI video products stop at generation or provide a black-box finished result. CutPilot keeps the output as a transparent, editable timeline. The user can see exactly which source clip was selected, how it was trimmed, why it was chosen, and change the result manually or conversationally.

The AI is the director; the timeline remains yours.

## Challenges

The hardest part was bridging probabilistic AI reasoning with deterministic editor state. Free-form model text is not safe enough to drive trims and source references, so the application uses strict Structured Outputs and then clamps/validates every EDL item against actual source metadata before execution.

Rendering was another challenge. For the MVP, the browser replays the EDL into a Canvas capture stream and records it with MediaRecorder, keeping the final render local and private.

## Accomplishments

- Real one-shot raw-footage → timeline transformation
- GPT-5.6 multimodal shot understanding
- Structured, executable AI editing decisions
- Editable drag-and-drop timeline
- Chat-to-edit
- Semantic media search
- Real preview and downloadable local render
- Zero-dependency demo mode with built-in sample footage

## What’s next

- Audio transcription and speaker-aware editing
- Automatic captions and subtitle track
- Beat-aware cuts and music synchronization
- Operation-based AI editing with undo/redo
- FFmpeg/Remotion cloud render workers
- Collaborative review links and team projects

## 3-minute demo script

### 0:00–0:15 — Problem
“Video editing starts with hours of watching and organizing footage before the creative work even begins. CutPilot lets you start with intent instead.”

### 0:15–0:35 — Raw footage
Load four demo clips. Point out the product shot, presenter, bad take, and feature demo.

### 0:35–1:10 — One-shot generation
Show the prompt and click **Generate first cut**.
Explain: “GPT-5.6 first understands each shot, then returns a structured edit decision list — clip IDs, trims, order, transitions, and text. CutPilot executes it directly.”

### 1:10–1:40 — Timeline / bad take
Show that the bad take was excluded. Play the generated timeline.

### 1:40–2:05 — Chat-to-edit
Type: `make the second clip 1 second shorter`.
Show timeline update immediately. Change text or drag a clip.

### 2:05–2:30 — Export
Click **Export video** and show the local browser-native render.

### 2:30–2:50 — Technical depth
Show architecture briefly: frame sampling → GPT-5.6 vision → Structured Outputs → executable EDL → renderer.
Show the Codex contribution from the actual Codex session used to build/refactor core functionality.

### 2:50–3:00 — Closing
“CutPilot doesn’t just tell you how to edit. It turns creative intent into an editable, executable cut. Talk to your footage. Ship the cut.”
