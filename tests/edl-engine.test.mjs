import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperation, applyOperations, createOperation, EdlValidationError, timelineDuration } from '../public/lib/edl-engine.js';
import { EdlHistory } from '../public/lib/history.js';

const media = { a: { id: 'a', duration: 10 }, b: { id: 'b', duration: 4 } };
const clip = (id = 'c1', sourceId = 'a') => ({ id, sourceId, start: 1, end: 5, transition: 'cut', textOverlay: '' });
const op = (type, fields = {}) => createOperation(type, { operationId: `op-${type}-${Math.random()}`, ...fields });

test('add_clip inserts a validated clip', () => {
  const result = applyOperation([], op('add_clip', { index: 0, clip: clip() }), media);
  assert.deepEqual(result.map((item) => item.id), ['c1']);
});

test('remove_clip removes only the addressed clip', () => {
  const result = applyOperation([clip(), clip('c2')], op('remove_clip', { clipId: 'c1' }), media);
  assert.deepEqual(result.map((item) => item.id), ['c2']);
});

test('trim_clip accepts valid absolute trims', () => {
  const result = applyOperation([clip()], op('trim_clip', { clipId: 'c1', start: 2, end: 7 }), media);
  assert.deepEqual([result[0].start, result[0].end], [2, 7]);
});

test('trim_clip supports shortening the end by a delta', () => {
  const result = applyOperation([clip()], op('trim_clip', { clipId: 'c1', trimEndSeconds: 1 }), media);
  assert.equal(result[0].end, 4);
});

test('invalid trim is rejected without mutating input', () => {
  const timeline = [clip()];
  assert.throws(() => applyOperation(timeline, op('trim_clip', { clipId: 'c1', start: 6, end: 2 }), media), EdlValidationError);
  assert.deepEqual(timeline, [clip()]);
});

test('move_clip preserves stable clip IDs', () => {
  const result = applyOperation([clip(), clip('c2')], op('move_clip', { clipId: 'c1', index: 1 }), media);
  assert.deepEqual(result.map((item) => item.id), ['c2', 'c1']);
});

test('set_transition validates and applies supported values', () => {
  const result = applyOperation([clip()], op('set_transition', { clipId: 'c1', transition: 'fade' }), media);
  assert.equal(result[0].transition, 'fade');
  assert.throws(() => applyOperation([clip()], op('set_transition', { clipId: 'c1', transition: 'wipe' }), media), /Unsupported transition/);
});

test('set_text changes only overlay text', () => {
  const result = applyOperation([clip()], op('set_text', { clipId: 'c1', text: 'Meet Aurora' }), media);
  assert.equal(result[0].textOverlay, 'Meet Aurora');
  assert.equal(result[0].id, 'c1');
});

test('unknown clip IDs are rejected', () => {
  assert.throws(() => applyOperation([clip()], op('remove_clip', { clipId: 'missing' }), media), /Unknown timeline clip ID/);
});

test('unknown source IDs are rejected on add', () => {
  assert.throws(() => applyOperation([], op('add_clip', { index: 0, clip: clip('x', 'missing') }), media), /Unknown source media ID/);
});

test('operation IDs are required and duplicates in a batch are rejected', () => {
  assert.throws(() => applyOperation([clip()], { type: 'remove_clip', clipId: 'c1' }, media), /operationId/);
  const operation = op('set_text', { clipId: 'c1', text: 'x' });
  assert.throws(() => applyOperations([clip()], [operation, operation], media), /Duplicate operation ID/);
});

test('timeline duration integrity follows trim and removal operations', () => {
  const timeline = [clip(), { ...clip('c2', 'b'), start: 0, end: 4 }];
  const trimmed = applyOperation(timeline, op('trim_clip', { clipId: 'c1', end: 3 }), media);
  assert.equal(timelineDuration(trimmed), 6);
  assert.equal(timelineDuration(applyOperation(trimmed, op('remove_clip', { clipId: 'c2' }), media)), 2);
});

test('empty timeline has zero duration and rejects addressed edits', () => {
  assert.equal(timelineDuration([]), 0);
  assert.throws(() => applyOperation([], op('remove_clip', { clipId: 'c1' }), media), /Unknown timeline clip ID/);
});

test('history undo restores the exact prior timeline', () => {
  const history = new EdlHistory([clip()]);
  history.execute(op('set_text', { clipId: 'c1', text: 'new' }), media);
  assert.equal(history.undo()[0].textOverlay, '');
  assert.equal(history.canRedo, true);
});

test('history redo reapplies the edited timeline', () => {
  const history = new EdlHistory([clip()]);
  history.execute(op('trim_clip', { clipId: 'c1', end: 4 }), media);
  history.undo();
  assert.equal(history.redo()[0].end, 4);
});

test('a new edit clears redo history', () => {
  const history = new EdlHistory([clip()]);
  history.execute(op('set_text', { clipId: 'c1', text: 'one' }), media);
  history.undo();
  history.execute(op('set_text', { clipId: 'c1', text: 'two' }), media);
  assert.equal(history.canRedo, false);
});

