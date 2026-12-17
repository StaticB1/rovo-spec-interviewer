import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpec,
  toStorage,
  pageTitle,
  backlogItems,
  itemDescription,
  epicDescription,
  pickIssueType,
  label,
  article,
} from '../src/spec.js';

const sample = {
  metadata: { projectName: 'Refund portal', clientName: 'Support team' },
  executiveSummary: {
    overview: 'A self-service page where customers request refunds.',
    goals: ['Halve refund tickets'],
    targetUsers: [{ group: 'customers', description: 'People who bought online' }],
  },
  functionalRequirements: [{ id: 'FR-001', title: 'Request a refund', priority: 'High', description: 'Customers request a refund for an order.' }],
  nonFunctionalRequirements: [{ id: 'NFR-001', category: 'Performance', requirement: 'Fast page', detail: 'Under 2 s' }],
  userStories: [
    { id: 'US-001', role: 'customer', action: 'request a refund for an order', benefit: 'I get my money back', acceptanceCriteria: ['Only orders under 30 days', 'Email sent'] },
  ],
  openQuestions: ['Partial refunds?'],
  extraField: 'dropped',
};

test('parseSpec reads a JSON string, fenced or not, and drops unknown fields', () => {
  const s = parseSpec('```json\n' + JSON.stringify(sample) + '\n```');
  assert.equal(s.metadata.projectName, 'Refund portal');
  assert.equal(s.extraField, undefined);
  assert.equal(s.userStories[0].acceptanceCriteria.length, 2);
  assert.deepEqual(s.constraints, []);
});

test('parseSpec fixes bad enums and fills missing ids', () => {
  const s = parseSpec({
    metadata: { projectName: 'X' },
    functionalRequirements: [{ title: 'A', priority: 'Urgent' }],
    nonFunctionalRequirements: [{ requirement: 'B', category: 'Speed' }],
  });
  assert.equal(s.functionalRequirements[0].id, 'FR-001');
  assert.equal(s.functionalRequirements[0].priority, 'Medium');
  assert.equal(s.nonFunctionalRequirements[0].category, 'Other');
});

test('parseSpec refuses bad JSON and a missing project name in plain words', () => {
  assert.throws(() => parseSpec('{not json'), /not valid JSON/);
  assert.throws(() => parseSpec({ metadata: {} }), /no project name/);
});

test('toStorage escapes text and skips empty sections', () => {
  const s = parseSpec({ ...sample, constraints: ['<script>&"'] });
  const html = toStorage(s, { when: new Date('2026-12-10T00:00:00Z') });
  assert.match(html, /&lt;script&gt;&amp;&quot;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<h2>Functional requirements<\/h2>/);
  assert.doesNotMatch(html, /Business rules/);
  assert.match(html, /As a customer, I want to request a refund/);
  assert.match(html, /ac:name="note"/);
  assert.match(html, /2026-12-10/);
});

test('pageTitle names project and client', () => {
  assert.equal(pageTitle(parseSpec(sample)), 'Refund portal (Support team): requirements');
});

test('backlogItems uses stories, else functional requirements', () => {
  const s = parseSpec(sample);
  const items = backlogItems(s);
  assert.equal(items.length, 1);
  assert.equal(items[0].summary, 'US-001: Customer can request a refund for an order');
  const noStories = backlogItems(parseSpec({ ...sample, userStories: [] }));
  assert.equal(noStories[0].summary, 'FR-001: Request a refund');
  assert.equal(noStories[0].priority, 'High');
});

test('ADF descriptions are valid shapes with criteria and a link back', () => {
  const s = parseSpec(sample);
  const d = itemDescription(backlogItems(s)[0], { specUrl: 'https://x.atlassian.net/wiki/p/1', projectName: 'Refund portal' });
  assert.equal(d.type, 'doc');
  assert.equal(d.version, 1);
  assert.ok(d.content.some((n) => n.type === 'bulletList' && n.content.length === 2));
  const link = JSON.stringify(d).includes('"href":"https://x.atlassian.net/wiki/p/1"');
  assert.ok(link);
  for (const p of d.content.filter((n) => n.type === 'paragraph')) {
    for (const t of p.content) assert.ok(t.text.length > 0, 'ADF text nodes must not be empty');
  }
  const e = epicDescription(s, {});
  assert.equal(e.content[0].content[0].text, 'A self-service page where customers request refunds.');
});

test('pickIssueType prefers in order and skips subtasks', () => {
  const types = [{ id: '1', name: 'Sub-task', subtask: true }, { id: '2', name: 'Task' }, { id: '3', name: 'Story' }];
  assert.equal(pickIssueType(types, ['Story', 'Task']).id, '3');
  assert.equal(pickIssueType(types, ['Epic']), null);
  assert.equal(pickIssueType([{ id: '9', name: 'Story', subtask: true }], ['Story']), null);
});

test('label and article', () => {
  assert.equal(label('Refund Portal v2!'), 'refund-portal-v2');
  assert.equal(label('***'), 'requirements');
  assert.equal(article('admin'), 'an admin');
  assert.equal(article('the team'), 'the team');
});
