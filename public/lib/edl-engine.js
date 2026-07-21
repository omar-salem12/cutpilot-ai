const OPERATION_TYPES = new Set([
  'add_clip',
  'remove_clip',
  'trim_clip',
  'move_clip',
  'set_transition',
  'set_text',
]);

const TRANSITIONS = new Set(['cut', 'fade', 'dip']);

export class EdlValidationError extends Error {
  constructor(message, code = 'INVALID_OPERATION') {
    super(message);
    this.name = 'EdlValidationError';
    this.code = code;
  }
}

export function createOperation(type, fields = {}) {
  return {
    operationId: fields.operationId || `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    type,
    ...fields,
  };
}

export function timelineDuration(timeline) {
  return timeline.reduce((sum, clip) => sum + Math.max(0, clip.end - clip.start), 0);
}

export function validateTimeline(timeline, mediaById) {
  if (!Array.isArray(timeline)) throw new EdlValidationError('Timeline must be an array.', 'INVALID_TIMELINE');
  const ids = new Set();
  for (const clip of timeline) {
    if (!clip?.id || typeof clip.id !== 'string') throw new EdlValidationError('Every clip requires a stable ID.', 'INVALID_CLIP_ID');
    if (ids.has(clip.id)) throw new EdlValidationError(`Duplicate clip ID: ${clip.id}`, 'DUPLICATE_CLIP_ID');
    ids.add(clip.id);
    validateClip(clip, mediaById);
  }
  return true;
}

export function validateOperation(operation, timeline, mediaById) {
  if (!operation || typeof operation !== 'object') throw new EdlValidationError('Operation must be an object.');
  if (typeof operation.operationId !== 'string' || !operation.operationId.trim()) {
    throw new EdlValidationError('Operation requires a stable operationId.', 'INVALID_OPERATION_ID');
  }
  if (!OPERATION_TYPES.has(operation.type)) throw new EdlValidationError(`Unknown operation type: ${operation.type}`, 'UNKNOWN_OPERATION');
  validateTimeline(timeline, mediaById);

  const clipIndex = operation.clipId ? timeline.findIndex((clip) => clip.id === operation.clipId) : -1;
  if (operation.type !== 'add_clip' && clipIndex < 0) {
    throw new EdlValidationError(`Unknown timeline clip ID: ${operation.clipId || '(missing)'}`, 'UNKNOWN_CLIP_ID');
  }

  switch (operation.type) {
    case 'add_clip': {
      if (!operation.clip || typeof operation.clip !== 'object') throw new EdlValidationError('add_clip requires a clip.');
      if (timeline.some((clip) => clip.id === operation.clip.id)) throw new EdlValidationError(`Duplicate clip ID: ${operation.clip.id}`, 'DUPLICATE_CLIP_ID');
      validateClip(operation.clip, mediaById);
      validateIndex(operation.index ?? timeline.length, 0, timeline.length);
      break;
    }
    case 'trim_clip': {
      const current = timeline[clipIndex];
      const source = mediaById[current.sourceId];
      const start = operation.start == null ? current.start : finiteNumber(operation.start, 'start');
      let end = operation.end == null ? current.end : finiteNumber(operation.end, 'end');
      if (operation.trimEndSeconds != null) end -= finitePositive(operation.trimEndSeconds, 'trimEndSeconds');
      validateRange(start, end, source.duration);
      break;
    }
    case 'move_clip':
      validateIndex(operation.index, 0, Math.max(0, timeline.length - 1));
      break;
    case 'set_transition':
      if (!TRANSITIONS.has(operation.transition)) throw new EdlValidationError(`Unsupported transition: ${operation.transition}`, 'INVALID_TRANSITION');
      break;
    case 'set_text':
      if (typeof operation.text !== 'string') throw new EdlValidationError('set_text requires text.', 'INVALID_TEXT');
      break;
    default:
      break;
  }
  return true;
}

export function applyOperation(timeline, operation, mediaById) {
  validateOperation(operation, timeline, mediaById);
  const next = timeline.map((clip) => ({ ...clip }));
  const index = operation.clipId ? next.findIndex((clip) => clip.id === operation.clipId) : -1;

  switch (operation.type) {
    case 'add_clip':
      next.splice(operation.index ?? next.length, 0, normalizeClip(operation.clip));
      break;
    case 'remove_clip':
      next.splice(index, 1);
      break;
    case 'trim_clip': {
      const clip = next[index];
      if (operation.start != null) clip.start = Number(operation.start);
      if (operation.end != null) clip.end = Number(operation.end);
      if (operation.trimEndSeconds != null) clip.end -= Number(operation.trimEndSeconds);
      break;
    }
    case 'move_clip': {
      const [clip] = next.splice(index, 1);
      next.splice(operation.index, 0, clip);
      break;
    }
    case 'set_transition':
      next[index].transition = operation.transition;
      break;
    case 'set_text':
      next[index].textOverlay = operation.text;
      break;
    default:
      break;
  }

  validateTimeline(next, mediaById);
  return next;
}

export function applyOperations(timeline, operations, mediaById) {
  if (!Array.isArray(operations)) throw new EdlValidationError('Operations must be an array.');
  const seen = new Set();
  let next = timeline;
  for (const operation of operations) {
    if (seen.has(operation.operationId)) throw new EdlValidationError(`Duplicate operation ID: ${operation.operationId}`, 'DUPLICATE_OPERATION_ID');
    seen.add(operation.operationId);
    next = applyOperation(next, operation, mediaById);
  }
  return next;
}

function validateClip(clip, mediaById) {
  const source = mediaById?.[clip.sourceId];
  if (!source) throw new EdlValidationError(`Unknown source media ID: ${clip.sourceId}`, 'UNKNOWN_SOURCE_ID');
  const duration = finitePositive(source.duration, 'source duration');
  validateRange(finiteNumber(clip.start, 'start'), finiteNumber(clip.end, 'end'), duration);
  if (!TRANSITIONS.has(clip.transition)) throw new EdlValidationError(`Unsupported transition: ${clip.transition}`, 'INVALID_TRANSITION');
  if (typeof clip.textOverlay !== 'string') throw new EdlValidationError('Clip textOverlay must be a string.', 'INVALID_TEXT');
}

function validateRange(start, end, duration) {
  if (start < 0 || end <= start || end > duration) {
    throw new EdlValidationError(`Invalid trim range ${start}-${end} for ${duration}s source.`, 'INVALID_TRIM');
  }
}

function validateIndex(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new EdlValidationError(`Invalid timeline index: ${value}`, 'INVALID_INDEX');
}

function finiteNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new EdlValidationError(`${label} must be a finite number.`, 'INVALID_NUMBER');
  return number;
}

function finitePositive(value, label) {
  const number = finiteNumber(value, label);
  if (number <= 0) throw new EdlValidationError(`${label} must be greater than zero.`, 'INVALID_NUMBER');
  return number;
}

function normalizeClip(clip) {
  return {
    id: clip.id,
    sourceId: clip.sourceId,
    start: Number(clip.start),
    end: Number(clip.end),
    transition: clip.transition,
    textOverlay: clip.textOverlay,
  };
}

