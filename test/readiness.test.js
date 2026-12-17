import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpec } from '../src/spec.js';
import { readiness, vagueTerm, traceability } from '../src/readiness.js';

const full = () =>
  parseSpec({
    metadata: { projectName: 'Customer portal refunds' },
    executiveSummary: {
      overview: 'Customers ask for refunds in the portal instead of by email, and support answers every request within two working days.',
      goals: ['Halve refund emails to support'],
      targetUsers: [{ group: 'Customers' }, { group: 'Support agents' }],
    },
    functionalRequirements: [
      { id: 'FR-001', title: 'Refund request form', description: 'Customer enters the order number and picks a reason from a list.' },
      { id: 'FR-002', title: 'Manager approval over 200 dollars', description: 'Refunds over 200 dollars need a support manager to approve.' },
    ],
    nonFunctionalRequirements: [{ id: 'NFR-001', category: 'Performance', requirement: 'Form loads within 2 seconds', detail: '95th percentile under 2 s' }],
    userStories: [
      { id: 'US-001', role: 'customer', action: 'request a refund with my order number and a reason', requirementIds: ['FR-001'], acceptanceCriteria: ['Order number is required', 'Reason comes from a list'] },
      { id: 'US-002', role: 'support manager', action: 'approve refunds over 200 dollars', requirementIds: ['FR-002'], acceptanceCriteria: ['Requests over 200 dollars wait for approval', 'Approval is logged'] },
    ],
    business: { rules: ['Refunds within 30 days of purchase'] },
    constraints: ['Must use the existing shop database'],
    successCriteria: ['Refund emails down 50% in 3 months'],
  });

test('a complete, clear spec is ready to build', () => {
  const r = readiness(full());
  assert.equal(r.score, 100);
  assert.equal(r.gate, 'ready');
  assert.equal(r.flags.length, 0);
});

test('vague words are flagged with the text that caused them', () => {
  const s = full();
  s.functionalRequirements[0].description = 'The form must be fast and easy to use.';
  const r = readiness(s);
  const f = r.flags.find((x) => x.rule === 'vague-word');
  assert.equal(f.ref, 'FR-001');
  assert.equal(f.quote.includes('fast and easy'), true);
  assert.ok(r.parts.clarity < 20);
  assert.equal(vagueTerm('breakfast menu'), null);
  assert.equal(vagueTerm('reports etc.'), 'etc');
});

test('quality targets need a number and stories need two criteria', () => {
  const s = full();
  s.nonFunctionalRequirements[0] = { id: 'NFR-001', category: 'Performance', requirement: 'Pages load quickly', detail: '', sources: [] };
  s.userStories[1].acceptanceCriteria = ['Approval is logged'];
  const r = readiness(s);
  assert.ok(r.flags.some((f) => f.rule === 'no-target' && f.ref === 'NFR-001'));
  assert.ok(r.flags.some((f) => f.rule === 'few-criteria' && f.ref === 'US-002'));
  assert.ok(r.parts.testability < 25);
});

test('an open disagreement blocks the gate even with a high score', () => {
  const s = full();
  s.conflicts = [{ id: 'C-001', topic: 'Refund window', positions: [{ stakeholder: 'Tendai', says: '30 days' }, { stakeholder: 'Rudo', says: '14 days' }], status: 'open' }];
  const r = readiness(s);
  assert.equal(r.gate, 'not-ready');
  assert.equal(r.gateLabel, 'blocked by disagreements');
  assert.equal(r.flags[0].severity, 'blocker');
});

test('traceability maps requirements to stories and Jira keys', () => {
  const t = traceability(full(), { 'US-001': ['PORTAL-7'] });
  assert.deepEqual(t[0].storyIds, ['US-001']);
  assert.deepEqual(t[0].issueKeys, ['PORTAL-7']);
  assert.deepEqual(t[1].issueKeys, []);
});

test('an empty spec scores low and lists what is missing', () => {
  const r = readiness(parseSpec({ metadata: { projectName: 'X' } }));
  assert.ok(r.score < 20);
  assert.ok(r.flags.filter((f) => f.rule === 'missing-section').length >= 8);
});

test('one interview is never enough to be ready to build', () => {
  const one = readiness(full(), { stakeholders: 1 });
  assert.equal(one.score, 100);
  assert.equal(one.gate, 'almost');
  assert.equal(one.gateLabel, 'needs a second voice');
  assert.ok(one.flags.some((f) => f.rule === 'one-voice'));
  assert.equal(readiness(full(), { stakeholders: 2 }).gate, 'ready');
});
