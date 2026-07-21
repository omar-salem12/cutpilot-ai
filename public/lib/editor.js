export function clamp(value, min, max) {
  return Math.min(Math.max(Number(value) || 0, min), max);
}

export function normalizeTimeline(timeline, mediaById) {
  return timeline
    .filter((item) => mediaById[item.sourceId])
    .map((item, index) => {
      const source = mediaById[item.sourceId];
      const start = clamp(item.start, 0, Math.max(0, source.duration - 0.05));
      const end = clamp(item.end, start + 0.05, source.duration);
      return {
        id: item.id || `timeline-${index}-${Date.now()}`,
        sourceId: item.sourceId,
        start,
        end,
        transition: ["cut", "fade", "dip"].includes(item.transition) ? item.transition : "cut",
        textOverlay: String(item.textOverlay || ""),
      };
    });
}

export function projectDuration(timeline) {
  return timelineDuration(timeline);
}

export function findTimelinePosition(timeline, playheadSeconds) {
  let cursor = 0;
  for (let i = 0; i < timeline.length; i += 1) {
    const duration = Math.max(0, timeline[i].end - timeline[i].start);
    if (playheadSeconds <= cursor + duration || i === timeline.length - 1) {
      return {
        index: i,
        localTime: Math.max(0, Math.min(duration, playheadSeconds - cursor)),
        absoluteSourceTime: timeline[i].start + Math.max(0, playheadSeconds - cursor),
      };
    }
    cursor += duration;
  }
  return { index: -1, localTime: 0, absoluteSourceTime: 0 };
}

export function applyLocalCommand(timeline, command) {
  const lower = command.trim().toLowerCase();

  const removeMatch = lower.match(/remove (?:the )?(first|second|third|last) clip/);
  if (removeMatch) {
    const token = removeMatch[1];
    const index = token === "first" ? 0 : token === "second" ? 1 : token === "third" ? 2 : timeline.length - 1;
    if (!timeline[index]?.id) return null;
    return { operations: [createOperation('remove_clip', { clipId: timeline[index].id })], message: `Removed the ${token} clip.` };
  }

  const shorter = lower.match(/make (?:the )?(first|second|third|last) clip (\d+(?:\.\d+)?|one|two|three) seconds? shorter/);
  if (shorter) {
    const token = shorter[1];
    const seconds = ({ one: 1, two: 2, three: 3 })[shorter[2]] || Number(shorter[2]);
    const index = token === "first" ? 0 : token === "second" ? 1 : token === "third" ? 2 : timeline.length - 1;
    if (!timeline[index]?.id) return null;
    return { operations: [createOperation('trim_clip', { clipId: timeline[index].id, trimEndSeconds: seconds })], message: `Shortened the ${token} clip by ${seconds}s.` };
  }

  const textMatch = command.match(/add (?:some )?text (?:that says )?["'](.+?)["']/i);
  if (textMatch && timeline[0]?.id) {
    return { operations: [createOperation('set_text', { clipId: timeline[0].id, text: textMatch[1] })], message: `Added “${textMatch[1]}” to the opening clip.` };
  }

  return null;
}
import { createOperation, timelineDuration } from './edl-engine.js';
