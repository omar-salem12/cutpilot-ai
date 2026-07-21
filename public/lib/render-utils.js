export function transitionOpacity(type, elapsedSeconds) {
  const duration = type === 'fade' ? 0.45 : type === 'dip' ? 0.3 : 0;
  if (!duration) return 0;
  return Math.max(0, Math.min(1, 1 - (Math.max(0, elapsedSeconds) / duration)));
}

export function shouldStopRender(elapsedSeconds, expectedDuration) {
  return Number.isFinite(elapsedSeconds)
    && Number.isFinite(expectedDuration)
    && expectedDuration > 0
    && elapsedSeconds >= expectedDuration;
}

export function durationWithinTolerance(actualDuration, expectedDuration, tolerance = 1) {
  return Number.isFinite(actualDuration)
    && Number.isFinite(expectedDuration)
    && Math.abs(actualDuration - expectedDuration) < tolerance;
}

export function createStopController(stop) {
  let requested = false;
  let requestedAt = null;
  return {
    request(atSeconds) {
      if (requested) return false;
      requested = true;
      requestedAt = atSeconds;
      stop();
      return true;
    },
    get requested() { return requested; },
    get requestedAt() { return requestedAt; },
  };
}

export function drawVideoContain(ctx, video, width, height) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const vw = video.videoWidth || width;
  const vh = video.videoHeight || height;
  const scale = Math.min(width / vw, height / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  ctx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
}

export function drawTextOverlay(ctx, text, width, height) {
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
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const start = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((value, index) => ctx.fillText(value, x, start + index * lineHeight));
}
