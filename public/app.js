import { applyLocalCommand, normalizeTimeline, projectDuration } from './lib/editor.js';

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $('fileInput'), loadDemoBtn: $('loadDemoBtn'), exportBtn: $('exportBtn'), modeBadge: $('modeBadge'),
  mediaCount: $('mediaCount'), mediaLibrary: $('mediaLibrary'), mediaSearch: $('mediaSearch'), searchBtn: $('searchBtn'),
  projectTitle: $('projectTitle'), previewVideo: $('previewVideo'), previewPlaceholder: $('previewPlaceholder'), textOverlay: $('textOverlay'),
  playBtn: $('playBtn'), stopBtn: $('stopBtn'), timeReadout: $('timeReadout'), videoTrack: $('videoTrack'), textTrack: $('textTrack'),
  ruler: $('ruler'), clipCount: $('clipCount'), durationLabel: $('durationLabel'), inspector: $('inspector'),
  masterPrompt: $('masterPrompt'), generateBtn: $('generateBtn'), aiSummary: $('aiSummary'), chatLog: $('chatLog'), chatInput: $('chatInput'), chatSend: $('chatSend'),
  renderModal: $('renderModal'), renderTitle: $('renderTitle'), renderMessage: $('renderMessage'), renderProgress: $('renderProgress'), renderPercent: $('renderPercent'), closeModal: $('closeModal'),
  renderCanvas: $('renderCanvas'), renderVideo: $('renderVideo'), toast: $('toast'),
};

const state = {
  mode: 'demo',
  media: [],
  timeline: [],
  selectedTimelineId: null,
  searchResults: new Map(),
  previewCancelled: false,
  rendering: false,
};

const demoFiles = [
  { path: '/samples/01_aurora_product.mp4', name: '01_aurora_product.mp4', id: 'sample-product' },
  { path: '/samples/02_presenter_intro.mp4', name: '02_presenter_intro.mp4', id: 'sample-presenter' },
  { path: '/samples/03_bad_take.mp4', name: '03_bad_take.mp4', id: 'sample-bad-take' },
  { path: '/samples/04_feature_demo.mp4', name: '04_feature_demo.mp4', id: 'sample-feature' },
];

function uid(prefix = 'id') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function fmtTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const m = Math.floor(value / 60).toString().padStart(2, '0');
  const s = Math.floor(value % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function toast(message, error = false) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden', 'error');
  if (error) els.toast.classList.add('error');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

async function api(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

async function init() {
  try {
    const health = await fetch('/api/health').then((r) => r.json());
    state.mode = health.mode;
    els.modeBadge.textContent = health.mode === 'ai' ? `● GPT-5.6 LIVE` : '● DEMO MODE';
    els.modeBadge.classList.toggle('ai', health.mode === 'ai');
  } catch {
    els.modeBadge.textContent = '● OFFLINE';
  }
  bindEvents();
  renderAll();
}

function bindEvents() {
  els.fileInput.addEventListener('change', async (e) => {
    await addFiles([...e.target.files]);
    e.target.value = '';
  });
  els.loadDemoBtn.addEventListener('click', loadDemo);
  els.generateBtn.addEventListener('click', generateFirstCut);
  els.playBtn.addEventListener('click', playTimeline);
  els.stopBtn.addEventListener('click', stopPreview);
  els.exportBtn.addEventListener('click', renderExport);
  els.searchBtn.addEventListener('click', searchMedia);
  els.mediaSearch.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchMedia(); });
  els.chatSend.addEventListener('click', sendChatEdit);
  els.chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChatEdit(); });
  els.closeModal.addEventListener('click', () => els.renderModal.classList.add('hidden'));
}

async function loadDemo() {
  if (state.media.some((m) => m.id.startsWith('sample-'))) {
    toast('Demo footage is already loaded.');
    return;
  }
  els.loadDemoBtn.disabled = true;
  els.loadDemoBtn.textContent = 'Loading…';
  try {
    for (const item of demoFiles) {
      const blob = await fetch(item.path).then((r) => {
        if (!r.ok) throw new Error(`Could not load ${item.name}`);
        return r.blob();
      });
      const file = new File([blob], item.name, { type: 'video/mp4' });
      await addFile(file, item.id);
    }
    toast('Demo footage loaded. Generate a first cut.');
  } catch (error) {
    toast(error.message, true);
  } finally {
    els.loadDemoBtn.disabled = false;
    els.loadDemoBtn.textContent = 'Load demo footage';
  }
}

async function addFiles(files) {
  for (const file of files) {
    if (!file.type.startsWith('video/')) continue;
    await addFile(file);
  }
}

async function addFile(file, preferredId = null) {
  const url = URL.createObjectURL(file);
  const duration = await getVideoDuration(url);
  const thumb = await captureFrame(url, Math.min(Math.max(duration * 0.3, 0.05), Math.max(0.05, duration - 0.05))).catch(() => '');
  const media = {
    id: preferredId || uid('media'),
    file,
    url,
    name: file.name,
    duration,
    thumb,
    analysis: null,
    analyzing: false,
  };
  state.media.push(media);
  renderMedia();
  await analyzeClip(media);
}

function getVideoDuration(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.src = url;
    video.onloadedmetadata = () => resolve(Number.isFinite(video.duration) ? video.duration : 0);
    video.onerror = () => reject(new Error('Unable to read video metadata.'));
  });
}

async function captureFrame(url, time) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  await once(video, 'loadedmetadata');
  video.currentTime = Math.min(Math.max(time, 0), Math.max(0, video.duration - 0.03));
  await once(video, 'seeked');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 640 / Math.max(1, video.videoWidth));
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.72);
}

async function captureSampleFrames(media) {
  const positions = [0.18, 0.5, 0.82].map((p) => Math.min(Math.max(media.duration * p, 0.03), Math.max(0.03, media.duration - 0.04)));
  const frames = [];
  for (const time of positions) frames.push(await captureFrame(media.url, time));
  return frames;
}

async function analyzeClip(media) {
  media.analyzing = true;
  renderMedia();
  try {
    const frames = state.mode === 'ai' ? await captureSampleFrames(media) : [];
    const result = await api('/api/analyze-clip', {
      name: media.name,
      duration: media.duration,
      frames,
    });
    media.analysis = result.analysis;
  } catch (error) {
    console.error(error);
    media.analysis = { summary: 'Clip added; AI analysis unavailable.', visualTags: [], energy: 'medium', quality: 'usable', recommendedUse: 'Use manually.', avoid: false, reason: error.message };
  } finally {
    media.analyzing = false;
    renderMedia();
  }
}

async function ensureAnalyses() {
  const pending = state.media.filter((m) => !m.analysis && !m.analyzing);
  for (const media of pending) await analyzeClip(media);
  while (state.media.some((m) => m.analyzing)) await sleep(100);
}

async function generateFirstCut() {
  if (!state.media.length) {
    toast('Add clips or load the demo footage first.', true);
    return;
  }
  els.generateBtn.disabled = true;
  els.generateBtn.textContent = '✦ Understanding footage…';
  try {
    await ensureAnalyses();
    els.generateBtn.textContent = '✦ Building edit decision list…';
    const result = await api('/api/generate-plan', {
      prompt: els.masterPrompt.value,
      media: state.media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis })),
    });
    applyPlan(result.plan);
    els.aiSummary.innerHTML = `
      <div class="summary-title">${escapeHtml(result.plan.title)}</div>
      <p><strong>${result.mode === 'ai' ? 'GPT-5.6 direction:' : 'Demo direction:'}</strong> ${escapeHtml(result.plan.rationale)}</p>
      <p style="margin-top:7px">${escapeHtml(result.plan.finalCaption)}</p>`;
    addChat('ai', `Built “${result.plan.title}” — ${state.timeline.length} clips, ${projectDuration(state.timeline).toFixed(1)}s. The timeline is fully editable.`);
    toast('First cut generated. Press play.');
  } catch (error) {
    toast(error.message, true);
  } finally {
    els.generateBtn.disabled = false;
    els.generateBtn.textContent = '✦ Generate first cut';
  }
}

function applyPlan(plan) {
  const byId = Object.fromEntries(state.media.map((m) => [m.id, m]));
  state.timeline = normalizeTimeline((plan.clips || []).map((c) => ({ ...c, id: uid('tl') })), byId);
  state.selectedTimelineId = state.timeline[0]?.id || null;
  els.projectTitle.textContent = plan.title || 'AI Cut';
  renderAll();
  saveProjectSnapshot();
}

function saveProjectSnapshot() {
  const snapshot = {
    title: els.projectTitle.textContent,
    timeline: state.timeline.map(({ id, sourceId, start, end, transition, textOverlay }) => ({ id, sourceId, start, end, transition, textOverlay })),
    savedAt: new Date().toISOString(),
  };
  localStorage.setItem('cutpilot.lastProject', JSON.stringify(snapshot));
}

function renderAll() {
  renderMedia();
  renderTimeline();
  renderInspector();
}

function renderMedia() {
  els.mediaCount.textContent = String(state.media.length);
  if (!state.media.length) {
    els.mediaLibrary.className = 'media-library empty-state';
    els.mediaLibrary.innerHTML = '<div class="empty-icon">▧</div><strong>Drop in raw clips</strong><span>CutPilot samples frames, understands each shot, and builds an editable cut.</span>';
    return;
  }
  els.mediaLibrary.className = 'media-library';
  els.mediaLibrary.innerHTML = state.media.map((m) => {
    const search = state.searchResults.get(m.id);
    const tags = (m.analysis?.visualTags || []).slice(0, 3);
    return `<div class="media-card ${m.analysis?.avoid ? 'avoid' : ''} ${search > 0.25 ? 'search-hit' : ''}" data-media-id="${m.id}">
      ${m.thumb ? `<img class="media-thumb" src="${m.thumb}" alt="" />` : '<div class="media-thumb"></div>'}
      <div class="media-info">
        <div class="media-name" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</div>
        <div class="media-meta"><span>${m.analyzing ? '✦ analyzing…' : (m.analysis?.quality || 'ready')}</span><span>${m.duration.toFixed(1)}s</span></div>
        <div class="media-tags">${tags.map((t) => `<span class="media-tag">${escapeHtml(t)}</span>`).join('')}</div>
      </div>
    </div>`;
  }).join('');
}

function renderTimeline() {
  const total = projectDuration(state.timeline);
  els.clipCount.textContent = `${state.timeline.length} clip${state.timeline.length === 1 ? '' : 's'}`;
  els.durationLabel.textContent = `${total.toFixed(1)}s`;
  els.timeReadout.textContent = `00:00 / ${fmtTime(total)}`;
  const max = Math.max(5, Math.ceil(total));
  const ticks = [];
  for (let i = 0; i <= 4; i += 1) ticks.push(`<span>${((max * i) / 4).toFixed(0)}s</span>`);
  els.ruler.innerHTML = ticks.join('');

  if (!state.timeline.length) {
    els.videoTrack.innerHTML = '<div class="track-empty">Your AI-generated sequence appears here</div>';
    els.textTrack.innerHTML = '';
    els.previewPlaceholder.classList.remove('hidden');
    els.previewVideo.removeAttribute('src');
    return;
  }

  const byId = Object.fromEntries(state.media.map((m) => [m.id, m]));
  els.videoTrack.innerHTML = state.timeline.map((t, index) => {
    const m = byId[t.sourceId];
    const duration = t.end - t.start;
    return `<div class="timeline-clip ${state.selectedTimelineId === t.id ? 'selected' : ''}" draggable="true" data-index="${index}" data-timeline-id="${t.id}" style="--clip-flex:${Math.max(.7, duration)}">
      ${m?.thumb ? `<img class="timeline-clip-thumb" src="${m.thumb}" alt="" />` : ''}
      <div class="timeline-clip-overlay"></div>
      <div class="transition-chip">${escapeHtml(t.transition)}</div>
      <div class="timeline-clip-name">${escapeHtml(m?.name || 'Unknown clip')}</div>
      <div class="timeline-clip-time">${t.start.toFixed(1)} → ${t.end.toFixed(1)} · ${duration.toFixed(1)}s</div>
    </div>`;
  }).join('');
  els.textTrack.innerHTML = state.timeline.map((t) => `<div class="text-block" style="flex:${Math.max(.7, t.end - t.start)} 0 0">${t.textOverlay ? escapeHtml(t.textOverlay) : '—'}</div>`).join('');

  els.videoTrack.querySelectorAll('.timeline-clip').forEach((node) => {
    node.addEventListener('click', () => {
      state.selectedTimelineId = node.dataset.timelineId;
      renderTimeline(); renderInspector();
    });
    node.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', node.dataset.index));
    node.addEventListener('dragover', (e) => e.preventDefault());
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData('text/plain'));
      const to = Number(node.dataset.index);
      if (!Number.isInteger(from) || from === to) return;
      const [moved] = state.timeline.splice(from, 1);
      state.timeline.splice(to, 0, moved);
      renderAll(); saveProjectSnapshot();
    });
  });

  if (!els.previewVideo.src && state.timeline[0]) {
    const media = byId[state.timeline[0].sourceId];
    if (media) {
      els.previewVideo.src = media.url;
      els.previewVideo.currentTime = state.timeline[0].start;
    }
  }
  els.previewPlaceholder.classList.add('hidden');
}

function renderInspector() {
  const item = state.timeline.find((t) => t.id === state.selectedTimelineId);
  if (!item) { els.inspector.classList.add('hidden'); return; }
  const media = state.media.find((m) => m.id === item.sourceId);
  els.inspector.classList.remove('hidden');
  els.inspector.innerHTML = `
    <div class="field"><label>TRIM IN</label><input id="trimStart" type="number" min="0" max="${media?.duration || 0}" step="0.1" value="${item.start.toFixed(1)}"></div>
    <div class="field"><label>TRIM OUT</label><input id="trimEnd" type="number" min="0" max="${media?.duration || 0}" step="0.1" value="${item.end.toFixed(1)}"></div>
    <div class="field"><label>TRANSITION</label><select id="transitionSelect"><option value="cut">Cut</option><option value="fade">Fade</option><option value="dip">Dip</option></select></div>
    <div class="field"><label>TEXT OVERLAY</label><input id="overlayInput" value="${escapeAttribute(item.textOverlay)}" placeholder="No text"></div>
    <button id="deleteClip" class="btn ghost">Delete</button>`;
  $('transitionSelect').value = item.transition;
  const update = () => {
    const start = Number($('trimStart').value);
    const end = Number($('trimEnd').value);
    item.start = Math.max(0, Math.min(start, (media?.duration || end) - .05));
    item.end = Math.max(item.start + .05, Math.min(end, media?.duration || end));
    item.transition = $('transitionSelect').value;
    item.textOverlay = $('overlayInput').value;
    renderTimeline(); saveProjectSnapshot();
  };
  ['trimStart','trimEnd','transitionSelect','overlayInput'].forEach((id) => $(id).addEventListener('change', update));
  $('overlayInput').addEventListener('input', () => { item.textOverlay = $('overlayInput').value; renderTimeline(); saveProjectSnapshot(); });
  $('deleteClip').addEventListener('click', () => {
    state.timeline = state.timeline.filter((t) => t.id !== item.id);
    state.selectedTimelineId = state.timeline[0]?.id || null;
    renderAll(); saveProjectSnapshot();
  });
}

async function searchMedia() {
  const query = els.mediaSearch.value.trim();
  if (!query) { state.searchResults.clear(); renderMedia(); return; }
  if (!state.media.length) return toast('Add media first.', true);
  try {
    const result = await api('/api/search-media', {
      query,
      media: state.media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis })),
    });
    state.searchResults = new Map(result.results.map((r) => [r.sourceId, r.score]));
    renderMedia();
    const best = result.results[0];
    toast(best ? `Best match: ${state.media.find((m) => m.id === best.sourceId)?.name || 'clip'}` : 'No strong match found.');
  } catch (error) { toast(error.message, true); }
}

async function sendChatEdit() {
  const command = els.chatInput.value.trim();
  if (!command) return;
  if (!state.timeline.length) return toast('Generate a timeline first.', true);
  addChat('user', command);
  els.chatInput.value = '';

  const local = applyLocalCommand(state.timeline, command);
  if (state.mode !== 'ai' && local) {
    state.timeline = local.timeline;
    state.selectedTimelineId = state.timeline[0]?.id || null;
    addChat('ai', local.message);
    renderAll(); saveProjectSnapshot();
    return;
  }

  try {
    const result = await api('/api/chat-edit', {
      command,
      timeline: state.timeline,
      media: state.media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis })),
    });
    if (result.fallback) {
      if (local) {
        state.timeline = local.timeline;
        addChat('ai', local.message);
        renderAll(); saveProjectSnapshot();
      } else {
        addChat('ai', 'That edit needs live GPT-5.6. Set OPENAI_API_KEY, or try a demo command like “remove the second clip”.');
      }
      return;
    }
    applyPlan(result.plan);
    addChat('ai', `Done. ${result.plan.rationale || 'Timeline updated.'}`);
  } catch (error) { addChat('ai', `Could not apply edit: ${error.message}`); }
}

function addChat(type, message) {
  const div = document.createElement('div');
  div.className = `message ${type}`;
  div.textContent = message;
  els.chatLog.appendChild(div);
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

async function playTimeline() {
  if (!state.timeline.length) return toast('Generate a timeline first.', true);
  state.previewCancelled = false;
  els.previewPlaceholder.classList.add('hidden');
  const total = projectDuration(state.timeline);
  let elapsed = 0;
  try {
    for (let index = 0; index < state.timeline.length; index += 1) {
      if (state.previewCancelled) break;
      const item = state.timeline[index];
      const media = state.media.find((m) => m.id === item.sourceId);
      if (!media) continue;
      await playPreviewSegment(media, item, elapsed, total);
      elapsed += item.end - item.start;
    }
  } catch (error) {
    console.error(error);
    toast('Preview playback was interrupted.', true);
  }
}

async function playPreviewSegment(media, item, elapsedBefore, total) {
  const video = els.previewVideo;
  video.pause();
  video.src = media.url;
  await once(video, 'loadedmetadata');
  video.currentTime = item.start;
  await once(video, 'seeked');
  els.textOverlay.textContent = item.textOverlay || '';
  if (item.transition === 'fade') {
    video.style.opacity = '0';
    requestAnimationFrame(() => { video.style.transition = 'opacity .28s'; video.style.opacity = '1'; });
  } else if (item.transition === 'dip') {
    video.style.filter = 'brightness(.15)';
    requestAnimationFrame(() => { video.style.transition = 'filter .25s'; video.style.filter = 'brightness(1)'; });
  } else {
    video.style.opacity = '1'; video.style.filter = 'none'; video.style.transition = 'none';
  }
  await video.play();
  return new Promise((resolve) => {
    const tick = () => {
      if (state.previewCancelled || video.currentTime >= item.end || video.ended) {
        video.pause();
        els.textOverlay.textContent = '';
        return resolve();
      }
      const elapsed = elapsedBefore + (video.currentTime - item.start);
      els.timeReadout.textContent = `${fmtTime(elapsed)} / ${fmtTime(total)}`;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function stopPreview() {
  state.previewCancelled = true;
  els.previewVideo.pause();
  els.textOverlay.textContent = '';
  els.timeReadout.textContent = `00:00 / ${fmtTime(projectDuration(state.timeline))}`;
}

async function renderExport() {
  if (state.rendering) return;
  if (!state.timeline.length) return toast('Generate a timeline first.', true);
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    return toast('Browser-native rendering requires a Chromium-compatible browser.', true);
  }
  state.rendering = true;
  els.renderModal.classList.remove('hidden');
  els.closeModal.classList.add('hidden');
  els.renderTitle.textContent = 'Rendering your cut';
  els.renderMessage.textContent = 'CutPilot is replaying the EDL into a real browser-native WebM render.';
  setRenderProgress(0);

  try {
    const blob = await renderTimelineToWebM((p) => setRenderProgress(p));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(els.projectTitle.textContent || 'cutpilot-edit')}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    els.renderTitle.textContent = 'Render complete';
    els.renderMessage.textContent = 'Your finished cut was exported locally. No footage was uploaded for rendering.';
    els.closeModal.classList.remove('hidden');
    setRenderProgress(1);
  } catch (error) {
    console.error(error);
    els.renderTitle.textContent = 'Render failed';
    els.renderMessage.textContent = error.message;
    els.closeModal.classList.remove('hidden');
    toast(error.message, true);
  } finally {
    state.rendering = false;
  }
}

let renderAudioGraph = null;
async function getRenderAudioStream(video) {
  if (renderAudioGraph) return renderAudioGraph.destination.stream;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  const context = new AudioCtx();
  await context.resume();
  const source = context.createMediaElementSource(video);
  const destination = context.createMediaStreamDestination();
  source.connect(destination);
  renderAudioGraph = { context, source, destination };
  return destination.stream;
}

async function renderTimelineToWebM(onProgress) {
  const canvas = els.renderCanvas;
  const ctx = canvas.getContext('2d');
  const video = els.renderVideo;
  video.muted = false;
  video.volume = 1;
  const canvasStream = canvas.captureStream(30);
  const audioStream = await getRenderAudioStream(video).catch(() => null);
  if (audioStream) for (const track of audioStream.getAudioTracks()) canvasStream.addTrack(track);

  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported(type)) || '';
  const recorder = new MediaRecorder(canvasStream, mimeType ? { mimeType, videoBitsPerSecond: 5_000_000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = () => reject(recorder.error || new Error('MediaRecorder failed'));
  });
  recorder.start(500);

  const total = projectDuration(state.timeline);
  let completed = 0;
  for (const item of state.timeline) {
    const media = state.media.find((m) => m.id === item.sourceId);
    if (!media) continue;
    video.pause();
    video.src = media.url;
    await once(video, 'loadedmetadata');
    video.currentTime = item.start;
    await once(video, 'seeked');
    await video.play();

    await new Promise((resolve) => {
      const draw = () => {
        const segElapsed = Math.max(0, video.currentTime - item.start);
        drawVideoCover(ctx, video, canvas.width, canvas.height);
        if (item.textOverlay) drawOverlay(ctx, item.textOverlay, canvas.width, canvas.height);
        onProgress(Math.min(0.99, (completed + segElapsed) / Math.max(.01, total)));
        if (video.currentTime >= item.end || video.ended) {
          video.pause();
          return resolve();
        }
        requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
    });
    completed += item.end - item.start;
  }

  ctx.fillStyle = '#05060a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await sleep(160);
  recorder.stop();
  await stopped;
  return new Blob(chunks, { type: mimeType || 'video/webm' });
}

function drawVideoCover(ctx, video, width, height) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const vw = video.videoWidth || width, vh = video.videoHeight || height;
  const scale = Math.min(width / vw, height / vh);
  const dw = vw * scale, dh = vh * scale;
  ctx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
}

function drawOverlay(ctx, text, width, height) {
  ctx.save();
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.8)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#fff';
  wrapCanvasText(ctx, text, width / 2, height * .82, width * .84, 60);
  ctx.restore();
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(/\s+/); const lines = []; let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; } else line = test;
  }
  if (line) lines.push(line);
  const start = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((l, i) => ctx.fillText(l, x, start + i * lineHeight));
}

function setRenderProgress(value) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  els.renderProgress.style.width = `${pct}%`;
  els.renderPercent.textContent = `${pct}%`;
}

function once(target, event) {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error(`Media error while waiting for ${event}`)); };
    const cleanup = () => { target.removeEventListener(event, ok); target.removeEventListener('error', fail); };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function escapeHtml(value) { return String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[c])); }
function escapeAttribute(value) { return escapeHtml(value).replace(/`/g, '&#96;'); }
function slugify(value) { return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cutpilot-edit'; }

init();
