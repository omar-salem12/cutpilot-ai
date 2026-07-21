import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOperations, EdlValidationError } from './public/lib/edl-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const sampleDir = path.join(__dirname, 'samples');
const PORT = Number(process.env.PORT || 3000);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.6';

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = 20 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function extractOutputText(data) {
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  for (const item of data.output || []) {
    if (item.type !== 'message') continue;
    for (const content of item.content || []) {
      if (content.type === 'output_text' && typeof content.text === 'string') return content.text;
      if (content.type === 'refusal') throw new Error(content.refusal || 'Model refused the request');
    }
  }
  throw new Error('OpenAI response did not contain output text');
}

async function callOpenAI({ input, schemaName, schema, instructions }) {
  if (!OPENAI_API_KEY) return null;

  const payload = {
    model: MODEL,
    instructions,
    input,
    text: {
      format: {
        type: 'json_schema',
        name: schemaName,
        strict: true,
        schema,
      },
    },
  };

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();
  if (!response.ok) {
    const message = data?.error?.message || `OpenAI request failed (${response.status})`;
    throw new Error(message);
  }

  return JSON.parse(extractOutputText(data));
}

const clipAnalysisSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    visualTags: { type: 'array', items: { type: 'string' } },
    energy: { type: 'string', enum: ['low', 'medium', 'high'] },
    quality: { type: 'string', enum: ['poor', 'usable', 'strong'] },
    recommendedUse: { type: 'string' },
    avoid: { type: 'boolean' },
    reason: { type: 'string' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['summary', 'visualTags', 'energy', 'quality', 'recommendedUse', 'avoid', 'reason', 'confidence'],
  additionalProperties: false,
};

const editPlanSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    rationale: { type: 'string' },
    targetDuration: { type: 'number' },
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          start: { type: 'number' },
          end: { type: 'number' },
          transition: { type: 'string', enum: ['cut', 'fade', 'dip'] },
          textOverlay: { type: 'string' },
        },
        required: ['sourceId', 'start', 'end', 'transition', 'textOverlay'],
        additionalProperties: false,
      },
    },
    finalCaption: { type: 'string' },
  },
  required: ['title', 'rationale', 'targetDuration', 'clips', 'finalCaption'],
  additionalProperties: false,
};

const directorPlanSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    videoType: { type: 'string', enum: ['Product Launch', 'Social Reel', 'Founder Story', 'Tutorial'] },
    style: { type: 'string', enum: ['Punchy', 'Cinematic', 'Minimal', 'Energetic'] },
    targetDuration: { type: 'number', enum: [15, 30, 60] },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', enum: ['Hook', 'Story', 'Proof / Feature', 'CTA'] },
          sourceId: { type: 'string' },
          start: { type: 'number' },
          end: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['name', 'sourceId', 'start', 'end', 'reason'],
        additionalProperties: false,
      },
    },
    skipped: {
      type: 'array',
      items: {
        type: 'object',
        properties: { sourceId: { type: 'string' }, reason: { type: 'string' } },
        required: ['sourceId', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'summary', 'videoType', 'style', 'targetDuration', 'sections', 'skipped'],
  additionalProperties: false,
};

const mediaSearchSchema = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          score: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['sourceId', 'score', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};

const operationSchema = {
  anyOf: [
    operationVariant('remove_clip', { clipId: { type: 'string' } }, ['clipId']),
    operationVariant('trim_clip', {
      clipId: { type: 'string' },
      start: { type: ['number', 'null'] },
      end: { type: ['number', 'null'] },
      trimEndSeconds: { type: ['number', 'null'] },
    }, ['clipId', 'start', 'end', 'trimEndSeconds']),
    operationVariant('move_clip', { clipId: { type: 'string' }, index: { type: 'integer' } }, ['clipId', 'index']),
    operationVariant('set_transition', {
      clipId: { type: 'string' },
      transition: { type: 'string', enum: ['cut', 'fade', 'dip'] },
    }, ['clipId', 'transition']),
    operationVariant('set_text', { clipId: { type: 'string' }, text: { type: 'string' } }, ['clipId', 'text']),
    operationVariant('add_clip', {
      index: { type: 'integer' },
      clip: {
        type: 'object',
        properties: {
          id: { type: 'string' }, sourceId: { type: 'string' }, start: { type: 'number' }, end: { type: 'number' },
          transition: { type: 'string', enum: ['cut', 'fade', 'dip'] }, textOverlay: { type: 'string' },
        },
        required: ['id', 'sourceId', 'start', 'end', 'transition', 'textOverlay'],
        additionalProperties: false,
      },
    }, ['index', 'clip']),
  ],
};

const editOperationsSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    operations: { type: 'array', minItems: 1, maxItems: 12, items: operationSchema },
  },
  required: ['summary', 'operations'],
  additionalProperties: false,
};

function operationVariant(type, properties, required) {
  return {
    type: 'object',
    properties: { operationId: { type: 'string' }, type: { type: 'string', const: type }, ...properties },
    required: ['operationId', 'type', ...required],
    additionalProperties: false,
  };
}

function fallbackClipAnalysis(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('bad') || lower.includes('take')) {
    return {
      summary: 'A visibly unusable or intentionally marked bad take.',
      visualTags: ['bad take', 'outtake', 'discard'],
      energy: 'low',
      quality: 'poor',
      recommendedUse: 'Exclude from the final cut.',
      avoid: true,
      reason: 'The clip is marked as a bad take and would weaken the edit.',
      confidence: 0.98,
    };
  }
  if (lower.includes('product') || lower.includes('aurora')) {
    return {
      summary: 'Clean product beauty shot suitable for a hook or reveal.',
      visualTags: ['product', 'hero shot', 'launch', 'close-up'],
      energy: 'high',
      quality: 'strong',
      recommendedUse: 'Open with this clip or use it as the visual anchor.',
      avoid: false,
      reason: 'Strong product visibility and clear composition.',
      confidence: 0.93,
    };
  }
  if (lower.includes('feature')) {
    return {
      summary: 'Feature-focused demonstration shot with clear visual motion.',
      visualTags: ['feature', 'demo', 'motion', 'detail'],
      energy: 'high',
      quality: 'strong',
      recommendedUse: 'Use in the middle section to demonstrate value.',
      avoid: false,
      reason: 'The visual action communicates product capability.',
      confidence: 0.9,
    };
  }
  return {
    summary: 'Presenter or lifestyle clip that establishes context and human connection.',
    visualTags: ['presenter', 'lifestyle', 'context'],
    energy: 'medium',
    quality: 'usable',
    recommendedUse: 'Use as a short bridge after the opening hook.',
    avoid: false,
    reason: 'Useful narrative context, but should be trimmed tightly.',
    confidence: 0.78,
  };
}

function demoPlan(media, prompt = '') {
  const usable = media.filter((m) => !m.analysis?.avoid);
  const product = usable.find((m) => /product|aurora/i.test(m.name)) || usable[0];
  const feature = usable.find((m) => /feature/i.test(m.name)) || usable[1] || usable[0];
  const presenter = usable.find((m) => /presenter|intro/i.test(m.name)) || usable.find((m) => m.id !== product?.id && m.id !== feature?.id);
  const ordered = [product, presenter, feature].filter(Boolean);
  const clips = ordered.map((m, index) => ({
    sourceId: m.id,
    start: 0.15,
    end: Math.min(m.duration || 4, index === 0 ? 3.2 : 3.5),
    transition: index === 0 ? 'cut' : index === 1 ? 'fade' : 'cut',
    textOverlay: index === 0 ? 'Meet Aurora' : index === ordered.length - 1 ? 'Hydrate smarter' : '',
  }));
  return {
    title: 'Aurora Launch Cut',
    rationale: 'Start with the strongest product visual, keep the human context brief, remove the bad take, then land on a clear feature shot and CTA.',
    targetDuration: clips.reduce((s, c) => s + (c.end - c.start), 0),
    clips,
    finalCaption: 'A punchy launch edit built around product clarity, fast pacing, and a simple CTA.',
  };
}

export function demoDirectorPlan(media, settings) {
  const usable = media.filter((item) => !item.analysis?.avoid);
  const product = usable.find((item) => /product|aurora/i.test(item.name)) || usable[0];
  const presenter = usable.find((item) => /presenter|intro/i.test(item.name)) || usable.find((item) => item.id !== product?.id);
  const feature = usable.find((item) => /feature/i.test(item.name)) || usable.find((item) => item.id !== product?.id && item.id !== presenter?.id);
  const section = (name, item, start, end, reason) => item ? ({
    name,
    sourceId: item.id,
    start: Math.max(0, Math.min(start, Math.max(0, item.duration - 0.1))),
    end: Math.max(0.1, Math.min(end, item.duration)),
    reason,
  }) : null;
  const productEnd = Math.min(product?.duration || 0, 3.2);
  const article = /^[aeiou]/i.test(settings.style) ? 'An' : 'A';
  const sections = [
    section('Hook', product, 0.15, productEnd, 'The strongest product composition creates immediate visual clarity.'),
    section('Story', presenter, 0.15, Math.min(presenter?.duration || 0, 3.5), 'A tightly trimmed human moment establishes context and connection.'),
    section('Proof / Feature', feature, 0.15, Math.min(feature?.duration || 0, 3.5), 'Visible product action provides concrete proof of the core feature.'),
    section('CTA', product, Math.max(0, productEnd - 1.3), productEnd, 'Returning to the hero shot creates a clear branded closing beat.'),
  ].filter((item) => item && item.end > item.start);
  return {
    title: `${settings.style} ${settings.videoType} Director Plan`,
    summary: `${article} ${settings.style.toLowerCase()} ${settings.videoType.toLowerCase()} structured as hook, story, proof, and CTA. Demo Mode uses deterministic analyzed-clip selection.`,
    videoType: settings.videoType,
    style: settings.style,
    targetDuration: settings.targetDuration,
    sections,
    skipped: media.filter((item) => item.analysis?.avoid).map((item) => ({
      sourceId: item.id,
      reason: item.analysis?.reason || 'The clip was marked unsuitable during analysis.',
    })),
  };
}

export function safeDirectorPlan(plan, media, settings) {
  const byId = Object.fromEntries(media.map((item) => [item.id, item]));
  const allowedSections = new Set(['Hook', 'Story', 'Proof / Feature', 'CTA']);
  const sections = [];
  for (const raw of plan?.sections || []) {
    const source = byId[raw.sourceId];
    if (!source || !allowedSections.has(raw.name) || !Number.isFinite(source.duration) || source.duration <= 0) continue;
    const start = Math.max(0, Math.min(Number(raw.start) || 0, Math.max(0, source.duration - 0.1)));
    const end = Math.min(source.duration, Number(raw.end) || source.duration);
    if (end <= start) continue;
    sections.push({ name: raw.name, sourceId: raw.sourceId, start, end, reason: String(raw.reason || '') });
  }
  if (!sections.length) throw new Error('Director Plan did not contain any valid sections.');
  const skipped = (plan?.skipped || [])
    .filter((item) => byId[item.sourceId] && !sections.some((sectionItem) => sectionItem.sourceId === item.sourceId))
    .map((item) => ({ sourceId: item.sourceId, reason: String(item.reason || '') }));
  return {
    title: String(plan.title || 'Director Plan'),
    summary: String(plan.summary || ''),
    videoType: settings.videoType,
    style: settings.style,
    targetDuration: settings.targetDuration,
    sections,
    skipped,
  };
}

export function directorPlanToEditPlan(directorPlan) {
  const clips = directorPlan.sections.map((sectionItem, index) => ({
    sourceId: sectionItem.sourceId,
    start: sectionItem.start,
    end: sectionItem.end,
    transition: index === 0 ? 'cut' : index === 1 ? 'fade' : 'cut',
    textOverlay: sectionItem.name === 'Hook' ? 'Meet Aurora' : sectionItem.name === 'CTA' ? 'Hydrate smarter' : '',
  }));
  return {
    title: directorPlan.title.replace('Director Plan', 'Cut'),
    rationale: directorPlan.summary,
    targetDuration: clips.reduce((sum, clip) => sum + clip.end - clip.start, 0),
    clips,
    finalCaption: `Built from the approved ${directorPlan.videoType} Director Plan.`,
  };
}

function safePlan(plan, media) {
  const byId = Object.fromEntries(media.map((m) => [m.id, m]));
  const clips = [];
  for (const raw of plan.clips || []) {
    const source = byId[raw.sourceId];
    if (!source) continue;
    const duration = Number(source.duration) || 0;
    let start = Math.max(0, Math.min(Number(raw.start) || 0, Math.max(0, duration - 0.1)));
    let end = Math.max(start + 0.1, Math.min(Number(raw.end) || duration, duration));
    if (end <= start) end = Math.min(duration, start + 0.5);
    clips.push({
      sourceId: raw.sourceId,
      start,
      end,
      transition: ['cut', 'fade', 'dip'].includes(raw.transition) ? raw.transition : 'cut',
      textOverlay: String(raw.textOverlay || ''),
    });
  }
  return {
    title: String(plan.title || 'AI Cut'),
    rationale: String(plan.rationale || ''),
    targetDuration: clips.reduce((s, c) => s + Math.max(0, c.end - c.start), 0),
    clips,
    finalCaption: String(plan.finalCaption || ''),
  };
}

async function handleAnalyzeClip(req, res) {
  const { name, duration, frames = [] } = await readJson(req);
  if (!Array.isArray(frames) || frames.length === 0 || !OPENAI_API_KEY) {
    return json(res, 200, { mode: 'demo', analysis: fallbackClipAnalysis(name) });
  }

  const content = [
    {
      type: 'input_text',
      text: `Analyze this video clip from sampled frames. Filename: ${name}. Duration: ${duration}s. Identify useful visual content, energy, quality, editing value, and whether it should be avoided. Do not infer audio that is not visible.`,
    },
    ...frames.slice(0, 4).map((image_url) => ({ type: 'input_image', image_url, detail: 'low' })),
  ];

  const analysis = await callOpenAI({
    input: [{ role: 'user', content }],
    schemaName: 'clip_analysis',
    schema: clipAnalysisSchema,
    instructions: 'You are a professional video editor and shot selector. Be concrete, concise, and grounded only in the supplied sampled frames and metadata.',
  });

  return json(res, 200, { mode: 'ai', analysis });
}

async function handleGeneratePlan(req, res) {
  const { prompt = '', media = [], directorPlan = null } = await readJson(req);
  if (!media.length) return json(res, 400, { error: 'Add at least one clip first.' });

  if (!OPENAI_API_KEY) {
    const demo = directorPlan ? directorPlanToEditPlan(safeDirectorPlan(directorPlan, media, directorPlan)) : demoPlan(media, prompt);
    return json(res, 200, { mode: 'demo', plan: safePlan(demo, media) });
  }

  const catalog = media.map((m) => ({
    id: m.id,
    name: m.name,
    duration: m.duration,
    analysis: m.analysis || null,
  }));

  const plan = await callOpenAI({
    input: `User edit request:\n${prompt}\n\nApproved Director Plan (follow it when supplied):\n${JSON.stringify(directorPlan, null, 2)}\n\nAvailable media catalog:\n${JSON.stringify(catalog, null, 2)}`,
    schemaName: 'video_edit_plan',
    schema: editPlanSchema,
    instructions: [
      'You are an expert short-form video editor.',
      'Create an executable edit decision list using only sourceId values that exist in the catalog.',
      'Respect source durations. Avoid clips flagged avoid=true unless the user explicitly requests them.',
      'Prefer tight pacing, a strong opening hook, coherent sequencing, and minimal text overlays.',
      'All start/end values are seconds within each source clip.',
    ].join(' '),
  });

  return json(res, 200, { mode: 'ai', plan: safePlan(plan, media) });
}

async function handleDirectorPlan(req, res) {
  const { videoType, style, targetDuration, media = [] } = await readJson(req);
  const settings = { videoType, style, targetDuration: Number(targetDuration) };
  if (!['Product Launch', 'Social Reel', 'Founder Story', 'Tutorial'].includes(settings.videoType)) return json(res, 400, { error: 'Choose a valid video type.' });
  if (!['Punchy', 'Cinematic', 'Minimal', 'Energetic'].includes(settings.style)) return json(res, 400, { error: 'Choose a valid style.' });
  if (![15, 30, 60].includes(settings.targetDuration)) return json(res, 400, { error: 'Choose a valid target duration.' });
  if (!media.length) return json(res, 400, { error: 'Add and analyze footage first.' });

  if (!OPENAI_API_KEY) {
    return json(res, 200, { mode: 'demo', directorPlan: safeDirectorPlan(demoDirectorPlan(media, settings), media, settings) });
  }

  const catalog = media.map((item) => ({ id: item.id, name: item.name, duration: item.duration, analysis: item.analysis || null }));
  const plan = await callOpenAI({
    input: `Director settings:\n${JSON.stringify(settings, null, 2)}\n\nAnalyzed media catalog:\n${JSON.stringify(catalog, null, 2)}`,
    schemaName: 'video_director_plan',
    schema: directorPlanSchema,
    instructions: [
      'You are a video director creating an explainable structure before editing.',
      'Build concise Hook, Story, Proof / Feature, and CTA sections when the available footage supports them.',
      'Use only supplied source IDs and valid source time ranges.',
      'Avoid footage marked avoid=true and explain every skipped clip.',
      'Respect the requested format, style, and target duration without inventing unavailable footage.',
    ].join(' '),
  });
  return json(res, 200, { mode: 'ai', directorPlan: safeDirectorPlan(plan, media, settings) });
}

async function handleSearchMedia(req, res) {
  const { query = '', media = [] } = await readJson(req);
  if (!query.trim()) return json(res, 200, { mode: OPENAI_API_KEY ? 'ai' : 'demo', results: [] });

  if (!OPENAI_API_KEY) {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const results = media
      .map((m) => {
        const hay = `${m.name} ${m.analysis?.summary || ''} ${(m.analysis?.visualTags || []).join(' ')}`.toLowerCase();
        const hits = tokens.filter((t) => hay.includes(t)).length;
        return { sourceId: m.id, score: hits / Math.max(1, tokens.length), reason: hits ? 'Matched filename or AI tags.' : 'Weak semantic match in demo mode.' };
      })
      .sort((a, b) => b.score - a.score);
    return json(res, 200, { mode: 'demo', results });
  }

  const results = await callOpenAI({
    input: `Search request: ${query}\n\nMedia catalog:\n${JSON.stringify(media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis })), null, 2)}`,
    schemaName: 'media_search_results',
    schema: mediaSearchSchema,
    instructions: 'Rank the supplied media by semantic relevance to the search request. Use only supplied sourceId values. score must be from 0 to 1.',
  });
  return json(res, 200, { mode: 'ai', results: results.results });
}

async function handleChatEdit(req, res) {
  const { command = '', media = [], timeline = [] } = await readJson(req);
  if (!command.trim()) return json(res, 400, { error: 'Type an edit instruction.' });

  if (!OPENAI_API_KEY) {
    return json(res, 200, { mode: 'demo', fallback: true, message: 'Demo mode uses local deterministic commands for simple edits.' });
  }

  const current = timeline.map((t, i) => ({ index: i, ...t }));
  const catalog = media.map((m) => ({ id: m.id, name: m.name, duration: m.duration, analysis: m.analysis || null }));
  const result = await callOpenAI({
    input: `Edit command: ${command}\n\nCurrent timeline:\n${JSON.stringify(current, null, 2)}\n\nAvailable media:\n${JSON.stringify(catalog, null, 2)}`,
    schemaName: 'video_edit_operations',
    schema: editOperationsSchema,
    instructions: [
      'You are editing an existing timeline from a natural-language instruction.',
      'Return only the smallest set of operations needed; never return a replacement timeline.',
      'Use stable clip IDs from the current timeline and unique operation IDs.',
      'For shortening a clip, prefer trim_clip with trimEndSeconds and null start/end.',
      'Use only valid source IDs, clip IDs, indices, and trim ranges.',
    ].join(' '),
  });
  const operations = validateChatOperations(result.operations, timeline, media);
  return json(res, 200, { mode: 'ai', operations, summary: result.summary });
}

export function validateChatOperations(operations, timeline, media) {
  const mediaById = Object.fromEntries(media.map((item) => [item.id, item]));
  try {
    applyOperations(timeline, operations, mediaById);
    return operations;
  } catch (error) {
    if (error instanceof EdlValidationError) throw new Error(`Invalid AI edit operation: ${error.message}`);
    throw error;
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = decodeURIComponent(url.pathname);
  let root = publicDir;
  if (pathname.startsWith('/samples/')) {
    root = sampleDir;
    pathname = pathname.slice('/samples'.length);
  }
  if (pathname === '/') pathname = '/index.html';
  const normalized = path.normalize(pathname).replace(/^([.][.][/\\])+/, '');
  const target = path.join(root, normalized);
  if (!target.startsWith(root)) return json(res, 403, { error: 'Forbidden' });
  try {
    const data = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.mp4' ? 'public, max-age=3600' : 'no-cache',
    });
    res.end(data);
  } catch {
    json(res, 404, { error: 'Not found' });
  }
}

export const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/api/health') {
      return json(res, 200, { ok: true, mode: OPENAI_API_KEY ? 'ai' : 'demo', model: MODEL });
    }
    if (req.method === 'POST' && req.url === '/api/analyze-clip') return await handleAnalyzeClip(req, res);
    if (req.method === 'POST' && req.url === '/api/director-plan') return await handleDirectorPlan(req, res);
    if (req.method === 'POST' && req.url === '/api/generate-plan') return await handleGeneratePlan(req, res);
    if (req.method === 'POST' && req.url === '/api/search-media') return await handleSearchMedia(req, res);
    if (req.method === 'POST' && req.url === '/api/chat-edit') return await handleChatEdit(req, res);
    if (req.method === 'GET') return await serveStatic(req, res);
    return json(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: error.message || 'Internal server error' });
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    console.log(`CutPilot AI running at http://localhost:${PORT}`);
    console.log(`Mode: ${OPENAI_API_KEY ? `GPT-5.6 (${MODEL})` : 'Demo fallback (set OPENAI_API_KEY for live AI)'}`);
  });
}
