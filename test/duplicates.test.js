import test from 'node:test';
import assert from 'node:assert/strict';
import { likeness } from '../src/similar.js';

test('a story and an issue that say the same thing are alike', () => {
  const l = likeness('US-003: As a customer, I want to get an email when my refund is approved or rejected', 'Email the customer when their refund is approved or rejected');
  assert.ok(l.shared >= 3 && l.score >= 0.6);
});

test('different work is not alike', () => {
  const l = likeness('US-004: As a finance manager, I want to see a monthly refund report by reason', 'Email the customer when their refund is approved or rejected');
  assert.ok(l.score < 0.6);
});
