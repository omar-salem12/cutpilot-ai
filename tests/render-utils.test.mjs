import test from 'node:test';
import assert from 'node:assert/strict';
import { createStopController, durationWithinTolerance, shouldStopRender, transitionOpacity } from '../public/lib/render-utils.js';

test('fade transition opacity decreases across the compositing window', () => {
  assert.equal(transitionOpacity('fade', 0), 1);
  assert.equal(transitionOpacity('fade', 0.225), 0.5);
  assert.equal(transitionOpacity('fade', 0.45), 0);
});

test('cut transitions have no compositing opacity', () => {
  assert.equal(transitionOpacity('cut', 0), 0);
});

test('authoritative render cutoff stops at the normalized EDL duration', () => {
  assert.equal(shouldStopRender(7.99, 8), false);
  assert.equal(shouldStopRender(8, 8), true);
  assert.equal(shouldStopRender(40, 8), true);
});

test('export duration tolerance rejects a frozen-frame tail', () => {
  assert.equal(durationWithinTolerance(8.4, 8), true);
  assert.equal(durationWithinTolerance(8.99, 8), true);
  assert.equal(durationWithinTolerance(9, 8), false);
  assert.equal(durationWithinTolerance(40, 8), false);
});

test('recorder stop controller requests stop exactly once', () => {
  let calls = 0;
  const controller = createStopController(() => { calls += 1; });
  assert.equal(controller.request(8.03), true);
  assert.equal(controller.request(40), false);
  assert.equal(calls, 1);
  assert.equal(controller.requestedAt, 8.03);
});
