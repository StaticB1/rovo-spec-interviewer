import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpec } from '../src/spec.js';
import { newRecord, mergeInterview } from '../src/merge.js';

const base = (fr) => parseSpec({ metadata: { projectName: 'Refunds' }, functionalRequirements: fr });
const now = '2026-12-18T00:00:00Z';

test('first interview tags every item with the stakeholder', () => {
  const { record, summary } = mergeInterview(newRecord('refunds', now), base([{ id: 'FR-001', title: 'Refund window', description: '30 days' }]), { name: 'Tendai', role: 'Support lead' }, now);
  assert.deepEqual(record.spec.functionalRequirements[0].sources, ['Tendai']);
  assert.equal(summary.added, 1);
  assert.equal(record.stakeholders[0].role, 'Support lead');
});

test('a second stakeholder changing what the first said becomes a disagreement', () => {
  let { record } = mergeInterview(newRecord('refunds', now), base([{ id: 'FR-001', title: 'Refund window', description: '30 days' }]), { name: 'Tendai' }, now);
  const r2 = mergeInterview(record, base([{ id: 'FR-001', title: 'Refund window', description: '14 days' }, { id: 'FR-002', title: 'Card refunds only' }]), { name: 'Rudo', role: 'Finance' }, now);
  record = r2.record;
  assert.equal(record.spec.functionalRequirements[0].description, '30 days');
  assert.equal(record.spec.conflicts.length, 1);
  const c = record.spec.conflicts[0];
  assert.equal(c.ref, 'FR-001');
  assert.deepEqual(c.positions.map((p) => p.stakeholder), ['Tendai', 'Rudo']);
  assert.deepEqual(record.spec.functionalRequirements[1].sources, ['Rudo']);
  assert.equal(r2.summary.disagreements.length, 1);
  assert.equal(record.stakeholders.length, 2);
});

test('a stakeholder may refine their own requirement', () => {
  let { record } = mergeInterview(newRecord('refunds', now), base([{ id: 'FR-001', title: 'Refund window', description: '30 days' }]), { name: 'Tendai' }, now);
  const r2 = mergeInterview(record, base([{ id: 'FR-001', title: 'Refund window', description: '30 days from delivery' }]), { name: 'tendai' }, now);
  assert.equal(r2.record.spec.functionalRequirements[0].description, '30 days from delivery');
  assert.equal(r2.record.spec.conflicts.length, 0);
});

test('settling a disagreement lets the agreed text through', () => {
  let { record } = mergeInterview(newRecord('refunds', now), base([{ id: 'FR-001', title: 'Refund window', description: '30 days' }]), { name: 'Tendai' }, now);
  record = mergeInterview(record, base([{ id: 'FR-001', title: 'Refund window', description: '14 days' }]), { name: 'Rudo' }, now).record;
  const settle = parseSpec({
    metadata: { projectName: 'Refunds' },
    functionalRequirements: [{ id: 'FR-001', title: 'Refund window', description: '14 days' }],
    conflicts: [{ id: 'C-001', topic: 'FR-001 Refund window', ref: 'FR-001', positions: [{ stakeholder: 'Owner', says: '14 days' }], status: 'resolved', resolution: '14 days, finance policy' }],
  });
  const r3 = mergeInterview(record, settle, { name: 'Owner', role: 'Product owner' }, now);
  assert.equal(r3.record.spec.functionalRequirements[0].description, '14 days');
  assert.equal(r3.record.spec.conflicts[0].status, 'resolved');
  assert.deepEqual(r3.summary.settled, ['C-001']);
});

test('nothing is deleted by a merge and lists are unioned', () => {
  const one = parseSpec({ metadata: { projectName: 'Refunds' }, executiveSummary: { goals: ['Fewer emails'] }, functionalRequirements: [{ id: 'FR-001', title: 'Form' }] });
  const two = parseSpec({ metadata: { projectName: 'Refunds' }, executiveSummary: { goals: ['fewer emails', 'Faster answers'] } });
  let { record } = mergeInterview(newRecord('refunds', now), one, { name: 'A' }, now);
  record = mergeInterview(record, two, { name: 'B' }, now).record;
  assert.equal(record.spec.functionalRequirements.length, 1);
  assert.deepEqual(record.spec.executiveSummary.goals, ['Fewer emails', 'Faster answers']);
});

test('an echoed old copy never reopens a settled disagreement', () => {
  let { record } = mergeInterview(newRecord('refunds', now), base([{ id: 'FR-001', title: 'Refund window', description: '30 days' }]), { name: 'Tendai' }, now);
  record = mergeInterview(record, base([{ id: 'FR-001', title: 'Refund window', description: '14 days' }]), { name: 'Rudo' }, now).record;
  const settle = parseSpec({ metadata: { projectName: 'Refunds' }, conflicts: [{ id: 'C-001', topic: 'FR-001 Refund window', status: 'resolved', resolution: '14 days' }] });
  record = mergeInterview(record, settle, { name: 'Owner' }, now).record;
  assert.equal(record.spec.conflicts[0].status, 'resolved');
  const stale = parseSpec({ metadata: { projectName: 'Refunds' }, conflicts: [{ id: 'C-001', topic: 'FR-001 Refund window', positions: [{ stakeholder: 'Tendai', says: '30 days' }], status: 'open' }] });
  record = mergeInterview(record, stale, { name: 'Tendai' }, now).record;
  assert.equal(record.spec.conflicts[0].status, 'resolved');
  assert.equal(record.spec.conflicts.length, 1);
});

test('a rule that only changes a number is a disagreement, and settling replaces it', () => {
  const r1 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds within 30 days of delivery'] } });
  const r2 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds within 14 days of delivery', 'Money goes back by Stripe'] } });
  let { record } = mergeInterview(newRecord('refunds', now), r1, { name: 'Tendai' }, now);
  const m2 = mergeInterview(record, r2, { name: 'Rudo' }, now);
  record = m2.record;
  assert.deepEqual(record.spec.business.rules, ['Refunds within 30 days of delivery', 'Money goes back by Stripe']);
  assert.equal(m2.summary.disagreements.length, 1);
  const c = record.spec.conflicts[0];
  assert.match(c.topic, /^Business rule/);
  const settle = parseSpec({
    metadata: { projectName: 'Refunds' },
    business: { rules: ['Refunds within 14 days of delivery'] },
    conflicts: [{ id: c.id, topic: c.topic, status: 'resolved', resolution: '14 days' }],
  });
  record = mergeInterview(record, settle, { name: 'Owner' }, now).record;
  assert.deepEqual(record.spec.business.rules, ['Refunds within 14 days of delivery', 'Money goes back by Stripe']);
});

test('a disagreement the agent already recorded is not raised twice', () => {
  const r1 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds within 30 days of delivery'] } });
  const r2 = parseSpec({
    metadata: { projectName: 'Refunds' },
    business: { rules: ['Refunds within 14 days of delivery'] },
    conflicts: [{ topic: 'Refund window', positions: [{ stakeholder: 'Tendai', says: '30 days' }, { stakeholder: 'Rudo', says: '14 days' }] }],
  });
  let { record } = mergeInterview(newRecord('refunds', now), r1, { name: 'Tendai' }, now);
  record = mergeInterview(record, r2, { name: 'Rudo' }, now).record;
  assert.equal(record.spec.conflicts.length, 1);
});

test('long changes are quoted as the words that differ', async () => {
  const { gist } = await import('../src/merge.js');
  const [a, b] = gist(
    'Agents see every request in one queue and approve or reject each one with a note that the customer can read later',
    'Agents see every request in one queue and approve or reject each one with a note, and requests over 200 dollars go to finance first',
  );
  assert.ok(a.startsWith('…') && b.includes('200 dollars'));
  assert.ok(!b.includes('Agents see every request'));
});

test('settling replaces a reworded rule and a vague placeholder, the way the demo said it', () => {
  const spec = (rules, conflicts) => parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules }, conflicts });
  let { record } = mergeInterview(
    newRecord('refunds', now),
    spec([
      'Refunds are only allowed within 30 days of delivery.',
      'Refunds are only allowed within a set period from delivery.',
      'No store credit is permitted.',
    ]),
    { name: 'Tendai' },
    now,
  );
  record.spec.conflicts = [{ id: 'C-001', topic: 'Refund window', ref: '', status: 'open', resolution: '', positions: [{ stakeholder: 'Tendai', says: '30 days' }, { stakeholder: 'Rudo', says: '14 days' }] }];
  // the agent echoes the stored rules (in any order) next to the settled one
  const settle = spec(
    ['Refunds are only allowed within 14 days from delivery.', 'Refunds are only allowed within 30 days of delivery.', 'No store credit is permitted.'],
    [{ id: 'C-001', topic: 'Refund window', status: 'resolved', resolution: '14 days from delivery' }],
  );
  record = mergeInterview(record, settle, { name: 'Farai' }, now).record;
  assert.deepEqual(record.spec.business.rules, ['Refunds are only allowed within 14 days from delivery.', 'No store credit is permitted.']);
});

test('a reworded rule with a new number is a disagreement; the same numbers are not', async () => {
  const { sameRule, placeholderFor } = await import('../src/merge.js');
  assert.ok(sameRule('Refunds within 30 days of delivery', 'Refunds are allowed within 14 days from delivery'));
  assert.ok(!sameRule('Refunds over 200 dollars need approval', 'Refunds go back to the original card'));
  assert.ok(placeholderFor('Refunds only within a set period from delivery', 'Refunds within 14 days from delivery'));
  assert.ok(!placeholderFor('No store credit is permitted', 'Refunds within 14 days from delivery'));
  const r1 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds within 30 days of delivery'] } });
  const r2 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds are allowed within 14 days from delivery'] } });
  const r3 = parseSpec({ metadata: { projectName: 'Refunds' }, business: { rules: ['Refunds allowed within 30 days from delivery'] } });
  let { record } = mergeInterview(newRecord('refunds', now), r1, { name: 'Tendai' }, now);
  const m2 = mergeInterview(record, r2, { name: 'Rudo' }, now);
  assert.equal(m2.summary.disagreements.length, 1);
  const m3 = mergeInterview(record, r3, { name: 'Tendai' }, now);
  assert.deepEqual(m3.record.spec.business.rules, ['Refunds within 30 days of delivery']);
  assert.equal(m3.summary.disagreements.length, 0);
});
