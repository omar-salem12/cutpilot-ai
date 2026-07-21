import { applyLocalCommand } from './lib/editor.js';
import { applyOperations, createOperation, timelineDuration, validateTimeline } from './lib/edl-engine.js';
import { EdlHistory } from './lib/history.js';
import { createStopController, drawTextOverlay, drawVideoContain, durationWithinTolerance, shouldStopRender, transitionOpacity } from './lib/render-utils.js';

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $('fileInput'), loadDemoBtn: $('loadDemoBtn'), exportBtn: $('exportBtn'), modeBadge: $('modeBadge'),
  mediaCount: $('mediaCount'), mediaLibrary: $('mediaLibrary'), mediaSearch: $('mediaSearch'), searchBtn: $('searchBtn'),
  projectTitle: $('projectTitle'), previewVideo: $('previewVideo'), previewPlaceholder: $('previewPlaceholder'), textOverlay: $('textOverlay'),
  playBtn: $('playBtn'), stopBtn: $('stopBtn'), undoBtn: $('undoBtn'), redoBtn: $('redoBtn'), timeReadout: $('timeReadout'), videoTrack: $('videoTrack'), textTrack: $('textTrack'),
  ruler: $('ruler'), clipCount: $('clipCount'), durationLabel: $('durationLabel'), inspector: $('inspector'),
  masterPrompt: $('masterPrompt'), generateBtn: $('generateBtn'), aiSummary: $('aiSummary'), chatLog: $('chatLog'), chatInput: $('chatInput'), chatSend: $('chatSend'),
  directorVideoType: $('directorVideoType'), directorStyle: $('directorStyle'), directorDuration: $('directorDuration'), buildDirectorBtn: $('buildDirectorBtn'), directorPlan: $('directorPlan'),
  renderModal: $('renderModal'), renderTitle: $('renderTitle'), renderMessage: $('renderMessage'), renderProgress: $('renderProgress'), renderPercent: $('renderPercent'), closeModal: $('closeModal'),
  decisionsList: $('decisionsList'), renderCanvas: $('renderCanvas'), cancelRender: $('cancelRender'), toast: $('toast'),
};

const history = new EdlHistory();

const state = {
  mode: 'demo',
  media: [],
  timeline: [],
  selectedTimelineId: null,
  searchResults: new Map(),
  previewCancelled: false,
  rendering: false,
  renderCancelled: false,
  directorPlan: null,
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
  els.buildDirectorBtn.addEventListener('click', buildDirectorPlan);
  [els.directorVideoType, els.directorStyle, els.directorDuration].forEach((control) => control.addEventListener('change', clearDirectorPlan));
  els.playBtn.addEventListener('click', playTimeline);
  els.stopBtn.addEventListener('click', stopPreview);
  els.undoBtn.addEventListener('click', undoEdit);
  els.redoBtn.addEventListener('click', redoEdit);
  els.exportBtn.addEventListener('click', renderExport);
  els.searchBtn.addEventListener('click', searchMedia);
  els.mediaSearch.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchMedia(); });
  els.chatSend.addEventListener('click', sendChatEdit);
  els.chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChatEdit(); });
  els.closeModal.addEventListener('click', () => els.renderModal.classList.add('hidden'));
  els.cancelRender.addEventListener('click', () => { state.renderCancelled = true; els.renderMessage.textContent = 'Cancelling render…'; });
  window.addEventListener('beforeunload', () => state.media.forEach((media) => URL.revokeObjectURL(media.url)));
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
  let duration;
  try {
    duration = await getVideoDuration(url);
    if (!Number.isFinite(duration) || duration <= 0.05) throw new Error(`“${file.name}” has no usable video duration.`);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new Error(`Could not add “${file.name}”: unsupported codec, broken file, or unreadable metadata. ${error.message}`);
  }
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
  clearDirectorPlan();
  renderMedia();
  await analyzeClip(media);
}

function getVideoDuration(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.src = url;
    const timer = setTimeout(() => reject(new Error('Timed out while reading video metadata.')), 12000);
    video.onloadedmetadata = () => { clearTimeout(timer); resolve(Number.isFinite(video.duration) ? video.duration : 0); };
    video.onerror = () => { clearTimeout(timer); reject(new Error('Unable to read video metadata.')); };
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
    renderDecisions();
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
      directorPlan: state.directorPlan,
      media: state.media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis })),
    });
    applyPlan(result.plan);
    els.aiSummary.innerHTML = `
      <div class="summary-title">${escapeHtml(result.plan.title)}</div>
      <p><strong>${result.mode === 'ai' ? 'GPT-5.6 direction:' : 'Demo direction:'}</strong> ${escapeHtml(result.plan.rationale)}</p>
      <p style="margin-top:7px">${escapeHtml(result.plan.finalCaption)}</p>`;
    addChat('ai', `Built “${result.plan.title}” — ${state.timeline.length} clips, ${timelineDuration(state.timeline).toFixed(1)}s. The timeline is fully editable.`);
    toast('First cut generated. Press play.');
  } catch (error) {
    toast(error.message, true);
  } finally {
    els.generateBtn.disabled = false;
    els.generateBtn.textContent = '✦ Generate first cut';
  }
}

async function buildDirectorPlan() {
  if (!state.media.length) return toast('Add clips or load the demo footage first.', true);
  els.buildDirectorBtn.disabled = true;
  els.buildDirectorBtn.textContent = 'Building structure…';
  try {
    await ensureAnalyses();
    const result = await api('/api/director-plan', {
      videoType: els.directorVideoType.value,
      style: els.directorStyle.value,
      targetDuration: Number(els.directorDuration.value),
      media: state.media.map((media) => ({ id: media.id, name: media.name, duration: media.duration, analysis: media.analysis })),
    });
    state.directorPlan = result.directorPlan;
    renderDirectorPlan(result.mode);
    toast(`${result.mode === 'ai' ? 'GPT-5.6' : 'Demo Mode'} Director Plan ready. Generate the first cut when approved.`);
  } catch (error) {
    toast(error.message, true);
  } finally {
    els.buildDirectorBtn.disabled = false;
    els.buildDirectorBtn.textContent = 'Build Director Plan';
  }
}

function clearDirectorPlan() {
  state.directorPlan = null;
  els.directorPlan.classList.add('hidden');
  els.directorPlan.innerHTML = '';
}

function renderDirectorPlan(mode) {
  const plan = state.directorPlan;
  if (!plan) return clearDirectorPlan();
  const byId = mediaById();
  els.directorPlan.classList.remove('hidden');
  els.directorPlan.innerHTML = `
    <div class="director-plan-header"><strong>${escapeHtml(plan.title)}</strong><p>${escapeHtml(plan.summary)}</p></div>
    ${plan.sections.map((sectionItem) => {
      const media = byId[sectionItem.sourceId];
      return `<div class="director-section"><div class="director-section-name">${escapeHtml(sectionItem.name)}</div><div>
        <strong>${escapeHtml(media?.name || sectionItem.sourceId)}</strong>
        <span>${sectionItem.start.toFixed(1)}s → ${sectionItem.end.toFixed(1)}s</span>
        <p>${escapeHtml(sectionItem.reason)}</p></div></div>`;
    }).join('')}
    <div class="director-skipped"><strong>SKIPPED FOOTAGE · ${mode === 'ai' ? 'GPT-5.6' : 'DEMO FALLBACK'}</strong><br>${plan.skipped.length ? plan.skipped.map((item) => `${escapeHtml(byId[item.sourceId]?.name || item.sourceId)} — ${escapeHtml(item.reason)}`).join('<br>') : 'No footage explicitly skipped.'}</div>`;
}

function applyPlan(plan) {
  const byId = Object.fromEntries(state.media.map((m) => [m.id, m]));
  const operations = (plan.clips || []).map((clip, index) => createOperation('add_clip', {
    index,
    clip: { ...clip, id: uid('tl') },
  }));
  state.timeline = applyOperations([], operations, byId);
  history.reset(state.timeline);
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
  renderDecisions();
  els.undoBtn.disabled = !history.canUndo;
  els.redoBtn.disabled = !history.canRedo;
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
  const total = timelineDuration(state.timeline);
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
      executeEdit(createOperation('move_clip', { clipId: state.timeline[from].id, index: to }), 'Move clip');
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
    const operations = [];
    if (start !== item.start || end !== item.end) operations.push(createOperation('trim_clip', { clipId: item.id, start, end }));
    if ($('transitionSelect').value !== item.transition) operations.push(createOperation('set_transition', { clipId: item.id, transition: $('transitionSelect').value }));
    if ($('overlayInput').value !== item.textOverlay) operations.push(createOperation('set_text', { clipId: item.id, text: $('overlayInput').value }));
    if (operations.length) executeEdit(operations, 'Inspector edit');
  };
  ['trimStart','trimEnd','transitionSelect','overlayInput'].forEach((id) => $(id).addEventListener('change', update));
  $('deleteClip').addEventListener('click', () => {
    executeEdit(createOperation('remove_clip', { clipId: item.id }), 'Delete clip');
  });
}

function mediaById() {
  return Object.fromEntries(state.media.map((media) => [media.id, media]));
}

function executeEdit(operations, label, chatMessage = '') {
  try {
    state.timeline = history.execute(operations, mediaById(), label);
    if (!state.timeline.some((clip) => clip.id === state.selectedTimelineId)) state.selectedTimelineId = state.timeline[0]?.id || null;
    if (chatMessage) addChat('ai', chatMessage);
    renderAll();
    saveProjectSnapshot();
    return true;
  } catch (error) {
    toast(error.message, true);
    return false;
  }
}

function undoEdit() {
  const timeline = history.undo();
  if (!timeline) return;
  state.timeline = timeline;
  state.selectedTimelineId = state.timeline[0]?.id || null;
  renderAll(); saveProjectSnapshot(); addChat('ai', 'Undid the last edit.');
}

function redoEdit() {
  const timeline = history.redo();
  if (!timeline) return;
  state.timeline = timeline;
  state.selectedTimelineId = state.timeline[0]?.id || null;
  renderAll(); saveProjectSnapshot(); addChat('ai', 'Redid the last edit.');
}

function renderDecisions() {
  if (!state.media.length) {
    els.decisionsList.innerHTML = '<div class="decision-empty">Analyze footage to see why clips are selected or skipped.</div>';
    return;
  }
  const selected = new Set(state.timeline.map((clip) => clip.sourceId));
  els.decisionsList.innerHTML = state.media.map((media) => {
    const analysis = media.analysis;
    const isSelected = selected.has(media.id);
    const status = isSelected ? 'SELECTED ✓' : analysis?.avoid ? 'SKIPPED ✕' : 'AVAILABLE';
    const confidence = analysis?.confidence == null ? '' : `<span>${Math.round(analysis.confidence * 100)}% confidence</span>`;
    return `<article class="decision-card ${isSelected ? 'selected' : analysis?.avoid ? 'skipped' : ''}">
      ${media.thumb ? `<img src="${media.thumb}" alt="">` : '<div class="decision-thumb"></div>'}
      <div><div class="decision-status">${status}</div><strong>${escapeHtml(analysis?.summary || (media.analyzing ? 'Analyzing…' : media.name))}</strong>
      <div class="decision-facts">Quality: ${escapeHtml(analysis?.quality || 'pending')} · Energy: ${escapeHtml(analysis?.energy || 'pending')}</div>
      <p>${escapeHtml(analysis?.reason || 'Analysis pending.')}</p>
      <small>${escapeHtml(analysis?.recommendedUse || '')}</small>${confidence}</div>
    </article>`;
  }).join('');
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
    executeEdit(local.operations, 'AI edit', `${local.message} Applied: ${describeOperations(local.operations)}`);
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
        executeEdit(local.operations, 'AI edit', `${local.message} Applied: ${describeOperations(local.operations)}`);
      } else {
        addChat('ai', 'That edit needs live GPT-5.6. Set OPENAI_API_KEY, or try a demo command like “remove the second clip”.');
      }
      return;
    }
    executeEdit(result.operations, 'AI edit', `${result.summary || 'Edit applied.'} Applied: ${describeOperations(result.operations)}`);
  } catch (error) { addChat('ai', `Could not apply edit: ${error.message}`); }
}

function describeOperations(operations) {
  return operations.map((operation) => `${operation.type} (${operation.operationId})`).join(', ');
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
  const total = timelineDuration(state.timeline);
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
  els.timeReadout.textContent = `00:00 / ${fmtTime(timelineDuration(state.timeline))}`;
}

async function renderExport() {
  if (state.rendering) return;
  if (!state.timeline.length) return toast('Generate a timeline first.', true);
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    return toast('Browser-native rendering requires a Chromium-compatible browser.', true);
  }
  state.rendering = true;
  state.renderCancelled = false;
  els.renderModal.classList.remove('hidden');
  els.closeModal.classList.add('hidden');
  els.cancelRender.classList.remove('hidden');
  els.renderTitle.textContent = 'Rendering your cut';
  els.renderMessage.textContent = 'CutPilot is replaying the EDL into a real browser-native WebM render.';
  setRenderProgress(0);

  try {
    const { blob, diagnostics } = await renderTimelineToWebM((p) => setRenderProgress(p));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(els.projectTitle.textContent || 'cutpilot-edit')}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    els.renderTitle.textContent = 'Render complete';
    const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
    els.renderMessage.innerHTML = [
      `Expected timeline duration: ${diagnostics.expectedTimelineDuration.toFixed(2)} seconds`,
      `Observed exported media duration: ${diagnostics.observedMediaDuration.toFixed(2)} seconds`,
      `Actual rendering elapsed time: ${diagnostics.actualRenderingElapsed.toFixed(2)} seconds`,
      `Recorder stop requested at: ${diagnostics.recorderStopRequestedAt.toFixed(2)} seconds`,
      `Recorder stopped at: ${diagnostics.recorderStoppedAt.toFixed(2)} seconds`,
      `Generated Blob size: ${sizeMb} MB`,
    ].join('<br>');
    els.closeModal.classList.remove('hidden');
    els.cancelRender.classList.add('hidden');
    setRenderProgress(1);
  } catch (error) {
    const cancelled = error.message.startsWith('Render cancelled');
    if (!cancelled) console.error(error);
    els.renderTitle.textContent = cancelled ? 'Render cancelled' : 'Render failed';
    els.renderMessage.textContent = error.message;
    els.closeModal.classList.remove('hidden');
    els.cancelRender.classList.add('hidden');
    toast(error.message, !cancelled);
  } finally {
    state.rendering = false;
    state.renderCancelled = false;
    els.cancelRender.classList.add('hidden');
  }
}

async function renderTimelineToWebM(onProgress) {
  const canvas = els.renderCanvas;
  const ctx = canvas.getContext('2d');
  const timeline = state.timeline.map((item) => ({ ...item }));
  const sources = mediaById();
  validateTimeline(timeline, sources);
  const expectedTimelineDuration = timelineDuration(timeline);
  if (expectedTimelineDuration <= 0) throw new Error('Cannot render an empty timeline.');

  const videos = await prepareRenderVideos(timeline, sources);
  const audioGraph = await createRenderAudioMix(videos).catch(() => null);
  const canvasStream = canvas.captureStream(30);
  const audioStream = audioGraph?.destination.stream || null;
  if (audioStream) for (const track of audioStream.getAudioTracks()) canvasStream.addTrack(track.clone());

  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported(type)) || '';
  const recorder = new MediaRecorder(canvasStream, mimeType ? { mimeType, videoBitsPerSecond: 5_000_000 } : undefined);
  const chunks = [];
  let recorderStarted = false;
  let animationFrameId = null;
  let recordingStartedAt = 0;
  let recorderStoppedAt = 0;
  let activeVideo = null;
  const segmentTimings = [];
  let renderDeadlineTimer = null;
  let abortActiveSegment = null;
  let deadlineReached = false;
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      recorderStoppedAt = activeRecordingSeconds(recordingStartedAt);
      resolve();
    };
    recorder.onerror = () => reject(recorder.error || new Error('MediaRecorder failed'));
  });
  const stopController = createStopController(() => {
    if (recorder.state !== 'inactive') recorder.stop();
  });

  try {
    const previousFrame = document.createElement('canvas');
    previousFrame.width = canvas.width;
    previousFrame.height = canvas.height;
    const previousCtx = previousFrame.getContext('2d');
    let completed = 0;

    recorder.start(250);
    recorderStarted = true;
    recordingStartedAt = performance.now();
    renderDeadlineTimer = setTimeout(() => {
      deadlineReached = true;
      abortActiveSegment?.();
    }, expectedTimelineDuration * 1000);

    for (let itemIndex = 0; itemIndex < timeline.length; itemIndex += 1) {
      if (state.renderCancelled) throw new Error('Render cancelled. No partial file was downloaded.');
      const item = timeline[itemIndex];
      const media = sources[item.sourceId];
      if (!media) throw new Error(`Render stopped: source clip ${item.sourceId} is missing.`);
      const video = videos[itemIndex];
      const clipDuration = item.end - item.start;
      const segmentStartedAt = performance.now();
      activeVideo = video;
      await video.play();
      await new Promise((resolve) => {
        let finished = false;
        const segmentTimeout = setTimeout(
          () => finishSegment(),
          Math.max(0, (clipDuration * 1000) - (performance.now() - segmentStartedAt)),
        );
        const finishSegment = () => {
          if (finished) return;
          finished = true;
          clearTimeout(segmentTimeout);
          if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
          animationFrameId = null;
          video.pause();
          abortActiveSegment = null;
          resolve();
        };
        abortActiveSegment = finishSegment;
        const draw = (now) => {
          const segmentElapsed = Math.min(clipDuration, Math.max(0, (now - segmentStartedAt) / 1000));
          const elapsedRenderTime = completed + segmentElapsed;
          if (state.renderCancelled) return finishSegment();

          drawVideoContain(ctx, video, canvas.width, canvas.height);
          if (itemIndex > 0 && item.transition === 'fade' && segmentElapsed < 0.45) {
            ctx.save();
            ctx.globalAlpha = transitionOpacity('fade', segmentElapsed);
            ctx.drawImage(previousFrame, 0, 0, canvas.width, canvas.height);
            ctx.restore();
          } else if (item.transition === 'dip' && segmentElapsed < 0.3) {
            ctx.fillStyle = `rgba(0,0,0,${transitionOpacity('dip', segmentElapsed)})`;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          if (item.textOverlay) drawTextOverlay(ctx, item.textOverlay, canvas.width, canvas.height);
          onProgress(Math.min(0.99, elapsedRenderTime / expectedTimelineDuration));

          if (segmentElapsed >= clipDuration
            || shouldStopRender(elapsedRenderTime, expectedTimelineDuration)
            || shouldStopRender(activeRecordingSeconds(recordingStartedAt), expectedTimelineDuration)) return finishSegment();
          animationFrameId = requestAnimationFrame(draw);
        };
        animationFrameId = requestAnimationFrame(draw);
      });
      segmentTimings.push((performance.now() - segmentStartedAt) / 1000);

      if (state.renderCancelled) throw new Error('Render cancelled. No partial file was downloaded.');
      previousCtx.clearRect(0, 0, previousFrame.width, previousFrame.height);
      previousCtx.drawImage(canvas, 0, 0);
      completed = Math.min(expectedTimelineDuration, completed + clipDuration);
      if (deadlineReached || shouldStopRender(completed, expectedTimelineDuration)) break;
    }

    for (const sourceVideo of videos) sourceVideo.pause();
    activeVideo = null;
    if (renderDeadlineTimer !== null) clearTimeout(renderDeadlineTimer);
    renderDeadlineTimer = null;
    const stopRequestedAt = activeRecordingSeconds(recordingStartedAt);
    recorder.requestData();
    stopController.request(stopRequestedAt);
    await stopped;
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    const observedMediaDuration = await measureWebMDuration(blob);
    if (!durationWithinTolerance(observedMediaDuration, expectedTimelineDuration)) {
      throw new Error(`Export duration ${observedMediaDuration.toFixed(2)}s did not match the ${expectedTimelineDuration.toFixed(2)}s EDL. Recorder stop requested at ${stopController.requestedAt.toFixed(2)}s and stopped at ${recorderStoppedAt.toFixed(2)}s. Segments: ${segmentTimings.map((value) => value.toFixed(2)).join(', ')}s.`);
    }
    return {
      blob,
      diagnostics: {
        expectedTimelineDuration,
        observedMediaDuration,
        actualRenderingElapsed: completed,
        recorderStopRequestedAt: stopController.requestedAt,
        recorderStoppedAt,
      },
    };
  } catch (error) {
    throw error;
  } finally {
    if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    if (renderDeadlineTimer !== null) clearTimeout(renderDeadlineTimer);
    renderDeadlineTimer = null;
    abortActiveSegment = null;
    activeVideo?.pause();
    for (const sourceVideo of videos) sourceVideo.pause();
    if (recorderStarted && recorder.state !== 'inactive') {
      stopController.request(activeRecordingSeconds(recordingStartedAt));
      await stopped.catch(() => {});
    }
    for (const track of canvasStream.getTracks()) track.stop();
    for (const sourceVideo of videos) {
      sourceVideo.removeAttribute('src');
      sourceVideo.load();
    }
    await audioGraph?.context.close().catch(() => {});
  }
}

async function prepareRenderVideos(timeline, sources) {
  return Promise.all(timeline.map(async (item) => {
    const media = sources[item.sourceId];
    if (!media) throw new Error(`Render stopped: source clip ${item.sourceId} is missing.`);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.playsInline = true;
    video.muted = false;
    video.volume = 1;
    video.src = media.url;
    await once(video, 'loadedmetadata');
    video.currentTime = item.start;
    await once(video, 'seeked');
    return video;
  }));
}

async function createRenderAudioMix(videos) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  const context = new AudioCtx();
  const destination = context.createMediaStreamDestination();
  for (const video of videos) context.createMediaElementSource(video).connect(destination);
  await context.resume();
  return { context, destination };
}

function activeRecordingSeconds(startedAt) {
  return Math.max(0, (performance.now() - startedAt) / 1000);
}

async function measureWebMDuration(blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.src = url;
  try {
    await once(video, 'loadedmetadata');
    if (Number.isFinite(video.duration)) return video.duration;
    const durationPromise = waitForFiniteMediaDuration(video, 2000);
    video.currentTime = 1e10;
    const measured = await durationPromise;
    if (Number.isFinite(measured)) return measured;
    throw new Error('Generated WebM did not expose a finite duration.');
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function waitForFiniteMediaDuration(video, timeoutMs) {
  return new Promise((resolve) => {
    const finish = () => {
      if (!Number.isFinite(video.duration)) return;
      cleanup();
      resolve(video.duration);
    };
    const timeout = setTimeout(() => { cleanup(); resolve(Number.NaN); }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener('durationchange', finish);
      video.removeEventListener('timeupdate', finish);
    };
    video.addEventListener('durationchange', finish);
    video.addEventListener('timeupdate', finish);
  });
}

function setRenderProgress(value) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  els.renderProgress.style.width = `${pct}%`;
  els.renderPercent.textContent = `${pct}%`;
}

function once(target, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out while waiting for media ${event}.`)); }, 15000);
    const ok = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error(`Media error while waiting for ${event}`)); };
    const cleanup = () => { clearTimeout(timer); target.removeEventListener(event, ok); target.removeEventListener('error', fail); };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function escapeHtml(value) { return String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[c])); }
function escapeAttribute(value) { return escapeHtml(value).replace(/`/g, '&#96;'); }
function slugify(value) { return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cutpilot-edit'; }

init();
