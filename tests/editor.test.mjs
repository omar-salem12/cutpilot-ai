import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLocalCommand, findTimelinePosition, normalizeTimeline, projectDuration } from '../public/lib/editor.js';

test('normalizes trims inside source duration', () => {
  const media = { a: { duration: 5 } };
  const [item] = normalizeTimeline([{ sourceId: 'a', start: -2, end: 99 }], media);
  assert.equal(item.start, 0);
  assert.equal(item.end, 5);
});

test('calculates project duration from trimmed ranges', () => {
  assert.equal(projectDuration([{ start: 1, end: 3 }, { start: 0, end: 4.5 }]), 6.5);
});

test('maps global playhead into correct source time', () => {
  const timeline = [{ start: 1, end: 3 }, { start: 4, end: 8 }];
  const pos = findTimelinePosition(timeline, 3);
  assert.equal(pos.index, 1);
  assert.equal(pos.absoluteSourceTime, 5);
});

test('handles conversational remove command locally', () => {
  const result = applyLocalCommand([{ id: 1 }, { id: 2 }, { id: 3 }], 'remove the second clip');
  assert.equal(result.operations[0].type, 'remove_clip');
  assert.equal(result.operations[0].clipId, 2);
});

test('handles a spelled-out conversational trim command', () => {
  const result = applyLocalCommand([{ id: 'a', start: 0, end: 3 }], 'Make the first clip one second shorter.');
  assert.equal(result.operations[0].type, 'trim_clip');
  assert.equal(result.operations[0].trimEndSeconds, 1);
});
