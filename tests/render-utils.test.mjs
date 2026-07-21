import test from 'node:test';
import assert from 'node:assert/strict';
import { transitionOpacity } from '../public/lib/render-utils.js';

test('fade transition opacity decreases across the compositing window', () => {
  assert.equal(transitionOpacity('fade', 0), 1);
  assert.equal(transitionOpacity('fade', 0.225), 0.5);
  assert.equal(transitionOpacity('fade', 0.45), 0);
});

test('cut transitions have no compositing opacity', () => {
  assert.equal(transitionOpacity('cut', 0), 0);
});

