import test from 'node:test';
import assert from 'node:assert/strict';
import { demoDirectorPlan, directorPlanToEditPlan, safeDirectorPlan } from '../server.mjs';
import { applyOperations, createOperation } from '../public/lib/edl-engine.js';

const media = [
  { id: 'product', name: 'aurora_product.mp4', duration: 4, analysis: { avoid: false } },
  { id: 'presenter', name: 'presenter_intro.mp4', duration: 4, analysis: { avoid: false } },
  { id: 'bad', name: 'bad_take.mp4', duration: 4, analysis: { avoid: true, reason: 'Visible restart.' } },
  { id: 'feature', name: 'feature_demo.mp4', duration: 4, analysis: { avoid: false } },
];
const settings = { videoType: 'Product Launch', style: 'Punchy', targetDuration: 15 };

test('demo Director Plan creates explainable sections and skips bad footage', () => {
  const plan = demoDirectorPlan(media, settings);
  assert.deepEqual(plan.sections.map((section) => section.name), ['Hook', 'Story', 'Proof / Feature', 'CTA']);
  assert.equal(plan.sections.some((section) => section.sourceId === 'bad'), false);
  assert.deepEqual(plan.skipped, [{ sourceId: 'bad', reason: 'Visible restart.' }]);
  assert.ok(plan.sections.every((section) => section.reason.length > 10));
});

test('Director Plan validation removes unknown sources and clamps ranges', () => {
  const raw = demoDirectorPlan(media, settings);
  raw.sections.push({ name: 'Hook', sourceId: 'missing', start: 0, end: 2, reason: 'Invalid source.' });
  raw.sections[0].end = 99;
  const safe = safeDirectorPlan(raw, media, settings);
  assert.equal(safe.sections.some((section) => section.sourceId === 'missing'), false);
  assert.equal(safe.sections[0].end, 4);
});

test('Director Plan converts into the existing validated EDL operation path', () => {
  const directorPlan = safeDirectorPlan(demoDirectorPlan(media, settings), media, settings);
  const editPlan = directorPlanToEditPlan(directorPlan);
  const operations = editPlan.clips.map((clip, index) => createOperation('add_clip', {
    operationId: `director-op-${index}`,
    index,
    clip: { ...clip, id: `director-clip-${index}` },
  }));
  const mediaById = Object.fromEntries(media.map((item) => [item.id, item]));
  const timeline = applyOperations([], operations, mediaById);
  assert.equal(timeline.length, directorPlan.sections.length);
  assert.deepEqual(timeline.map((clip) => clip.id), ['director-clip-0', 'director-clip-1', 'director-clip-2', 'director-clip-3']);
  assert.equal(timeline[1].transition, 'fade');
});

test('Director Plan conversion preserves section trims and text intent', () => {
  const directorPlan = safeDirectorPlan(demoDirectorPlan(media, settings), media, settings);
  const editPlan = directorPlanToEditPlan(directorPlan);
  assert.deepEqual(
    editPlan.clips.map((clip) => [clip.sourceId, clip.start, clip.end]),
    directorPlan.sections.map((section) => [section.sourceId, section.start, section.end]),
  );
  assert.equal(editPlan.clips[0].textOverlay, 'Meet Aurora');
  assert.equal(editPlan.clips.at(-1).textOverlay, 'Hydrate smarter');
});

