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
  return timeline.reduce((sum, item) => sum + Math.max(0, item.end - item.start), 0);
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
  const next = timeline.map((x) => ({ ...x }));

  const removeMatch = lower.match(/remove (?:the )?(first|second|third|last) clip/);
  if (removeMatch) {
    const token = removeMatch[1];
    const index = token === "first" ? 0 : token === "second" ? 1 : token === "third" ? 2 : next.length - 1;
    if (index >= 0 && index < next.length) next.splice(index, 1);
    return { timeline: next, message: `Removed the ${token} clip.` };
  }

  const shorter = lower.match(/make (?:the )?(first|second|third|last) clip (\d+(?:\.\d+)?) seconds? shorter/);
  if (shorter) {
    const token = shorter[1];
    const seconds = Number(shorter[2]);
    const index = token === "first" ? 0 : token === "second" ? 1 : token === "third" ? 2 : next.length - 1;
    if (next[index]) next[index].end = Math.max(next[index].start + 0.1, next[index].end - seconds);
    return { timeline: next, message: `Shortened the ${token} clip by ${seconds}s.` };
  }

  const textMatch = command.match(/add (?:some )?text (?:that says )?["'](.+?)["']/i);
  if (textMatch && next[0]) {
    next[0].textOverlay = textMatch[1];
    return { timeline: next, message: `Added “${textMatch[1]}” to the opening clip.` };
  }

  return null;
}
