import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChatOperations } from '../server.mjs';

const media = [{ id: 'a', duration: 5 }];
const timeline = [{ id: 'c1', sourceId: 'a', start: 0, end: 4, transition: 'cut', textOverlay: '' }];

test('server accepts a valid GPT operation without rewriting it', () => {
  const operations = [{ operationId: 'ai-1', type: 'trim_clip', clipId: 'c1', trimEndSeconds: 1 }];
  assert.deepEqual(validateChatOperations(operations, timeline, media), operations);
});

test('server rejects invalid GPT operations', () => {
  const operations = [{ operationId: 'ai-2', type: 'trim_clip', clipId: 'missing', trimEndSeconds: 1 }];
  assert.throws(() => validateChatOperations(operations, timeline, media), /Invalid AI edit operation/);
});

test('server rejects GPT operations that create impossible trims', () => {
  const operations = [{ operationId: 'ai-3', type: 'trim_clip', clipId: 'c1', trimEndSeconds: 10 }];
  assert.throws(() => validateChatOperations(operations, timeline, media), /Invalid trim range/);
});

