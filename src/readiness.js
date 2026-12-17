/**
 * Readiness of a requirements spec, worked out by code, not by the model, so the
 * same spec always gets the same score and every flag points at the text that
 * caused it. Pure functions only (tested in test/readiness.test.js).
 *
 *   completeness  40  the sections a team needs before building are filled in
 *   clarity       20  no vague words ("fast", "easy", "etc", "TBD") in requirements
 *   testability   25  every story has acceptance criteria; quality targets have numbers
 *   traceability  15  every functional requirement is covered by a user story
 *
 * Open disagreements between stakeholders block the gate whatever the score.
 *
 * Developed by: Statotech Systems
 */

export const VAGUE_TERMS = [
  'fast', 'quick', 'quickly', 'easy', 'easily', 'simple', 'simply', 'user-friendly', 'user friendly',
  'intuitive', 'seamless', 'seamlessly', 'robust', 'flexible', 'efficient', 'efficiently', 'etc', 'tbd',
  'tbc', 'as needed', 'as appropriate', 'and/or', 'various', 'several', 'many', 'minimal', 'optimal',
  'best possible', 'state of the art', 'modern', 'nice', 'appropriate', 'adequate', 'reasonable',
];

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const VAGUE_RE = new RegExp(`(^|[^a-z0-9-])(${VAGUE_TERMS.map(escRe).join('|')})(?=$|[^a-z0-9-])`, 'i');
const HAS_NUMBER = /\d/;

/** The first vague term in a piece of text, or null. */
export function vagueTerm(text) {
  const m = VAGUE_RE.exec(String(text || ''));
  return m ? m[2].toLowerCase() : null;
}

const words = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w));
const STOP = new Set(['should', 'must', 'will', 'with', 'that', 'this', 'from', 'their', 'they', 'have', 'into', 'when', 'able', 'user', 'users', 'system']);

/** Which user stories cover a functional requirement: explicit links first, then shared words. */
export function storiesFor(req, stories) {
  const linked = stories.filter((s) => (s.requirementIds || []).includes(String(req.id).toUpperCase()));
  if (linked.length) return linked;
  const rw = new Set(words(`${req.title} ${req.description}`));
  if (!rw.size) return [];
  return stories.filter((s) => {
    const sw = words(`${s.action} ${(s.acceptanceCriteria || []).join(' ')}`);
    const shared = sw.filter((w) => rw.has(w)).length;
    return shared >= 2;
  });
}

/** Requirement to stories to Jira issues. issueMap: story or requirement id to Jira keys. */
export function traceability(spec, issueMap = {}) {
  return spec.functionalRequirements.map((r) => {
    const storyIds = storiesFor(r, spec.userStories).map((s) => s.id);
    const keys = [...storyIds, r.id].flatMap((id) => issueMap[id] || []);
    return { id: r.id, title: r.title || r.description.slice(0, 80), storyIds, issueKeys: [...new Set(keys)] };
  });
}

const SECTIONS = [
  ['overview', 'Overview', (s) => s.executiveSummary.overview.length >= 40],
  ['goals', 'Goals', (s) => s.executiveSummary.goals.length >= 1],
  ['users', 'Target users', (s) => s.executiveSummary.targetUsers.length >= 1],
  ['functional', 'Functional requirements', (s) => s.functionalRequirements.length >= 2],
  ['quality', 'Quality targets', (s) => s.nonFunctionalRequirements.length >= 1],
  ['stories', 'User stories', (s) => s.userStories.length >= 1],
  ['criteria', 'Acceptance criteria', (s) => s.userStories.length > 0 && s.userStories.every((u) => u.acceptanceCriteria.length >= 2)],
  ['success', 'Success measures', (s) => s.successCriteria.length >= 1],
  ['limits', 'Constraints', (s) => s.constraints.length + s.dependencies.length >= 1],
  ['rules', 'Business rules', (s) => s.business.rules.length + s.business.compliance.length >= 1],
];

/**
 * Score a parsed spec. Returns { score, gate, gateLabel, parts, sections, flags,
 * blockers, counts }. flags are sorted blockers first and quote the text.
 */
const joinText = (...parts) =>
  parts
    .map((x) => String(x || '').trim().replace(/[.\s]+$/, ''))
    .filter(Boolean)
    .join('. ');

/** opts.stakeholders: how many people were interviewed (the gate wants two or more). */
export function readiness(spec, opts = {}) {
  const flags = [];
  const flag = (severity, rule, ref, message, quote) => flags.push({ severity, rule, ref, message, ...(quote ? { quote } : {}) });

  // completeness
  const sections = SECTIONS.map(([key, label, test]) => ({ key, label, done: Boolean(test(spec)) }));
  const completeness = Math.round((40 * sections.filter((x) => x.done).length) / SECTIONS.length);
  sections.filter((x) => !x.done).forEach((x) => flag('warning', 'missing-section', x.label, 'Not covered yet.'));

  // clarity
  const texts = [
    ...spec.functionalRequirements.map((r) => [r.id, joinText(r.title, r.description)]),
    ...spec.nonFunctionalRequirements.map((r) => [r.id, joinText(r.requirement, r.detail)]),
    ...spec.userStories.map((u) => [u.id, u.action]),
    ...spec.userStories.flatMap((u) => u.acceptanceCriteria.map((c, i) => [`${u.id} AC${i + 1}`, c])),
  ];
  let vague = 0;
  for (const [ref, t] of texts) {
    const term = vagueTerm(t);
    if (term && !HAS_NUMBER.test(t)) {
      vague += 1;
      flag('warning', 'vague-word', ref, `"${term}" can't be tested: say what it means in numbers or examples.`, t.slice(0, 160));
    }
  }
  const clarity = texts.length ? Math.max(0, 20 - 4 * vague) : 0;

  // testability
  let checks = 0;
  let passed = 0;
  for (const u of spec.userStories) {
    checks += 1;
    if (u.acceptanceCriteria.length >= 2) passed += 1;
    else flag('warning', 'few-criteria', u.id, `Has ${u.acceptanceCriteria.length} acceptance ${u.acceptanceCriteria.length === 1 ? 'criterion' : 'criteria'}; a tester needs at least two.`);
  }
  for (const r of spec.nonFunctionalRequirements) {
    checks += 1;
    if (HAS_NUMBER.test(`${r.requirement} ${r.detail}`)) passed += 1;
    else flag('warning', 'no-target', r.id, 'No measurable target: add a number, time or limit.', r.requirement);
  }
  const testability = checks ? Math.round((25 * passed) / checks) : 0;

  // traceability
  const trace = traceability(spec);
  const covered = trace.filter((t) => t.storyIds.length).length;
  trace.filter((t) => !t.storyIds.length).forEach((t) => flag('tip', 'no-story', t.id, 'No user story delivers this yet.', t.title));
  const traceScore = trace.length ? Math.round((15 * covered) / trace.length) : 0;

  // agreement
  const open = (spec.conflicts || []).filter((c) => c.status === 'open');
  open.forEach((c) =>
    flag('blocker', 'disagreement', c.id, `Stakeholders disagree on ${c.topic}.`, c.positions.map((p) => `${p.stakeholder || 'someone'}: ${p.says}`).join(' | ')),
  );
  if (spec.openQuestions.length > 3) flag('tip', 'open-questions', 'Open questions', `${spec.openQuestions.length} are still unanswered.`);
  const voices = Number(opts.stakeholders || 0);
  if (opts.stakeholders !== undefined && voices < 2) {
    flag('warning', 'one-voice', 'Stakeholders', 'Only one person interviewed. Talk to someone with a different role before building: that is where the disagreements are.');
  }

  const score = Math.min(100, completeness + clarity + testability + traceScore);
  const blockers = flags.filter((f) => f.severity === 'blocker');
  const oneVoice = opts.stakeholders !== undefined && voices < 2;
  let gate = 'not-ready';
  if (!blockers.length && score >= 80 && !oneVoice) gate = 'ready';
  else if (!blockers.length && score >= 60) gate = 'almost';
  const gateLabel = {
    ready: 'ready to build',
    almost: oneVoice && score >= 80 ? 'needs a second voice' : 'almost ready',
    'not-ready': blockers.length ? 'blocked by disagreements' : 'not ready',
  }[gate];
  const order = { blocker: 0, warning: 1, tip: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    score,
    gate,
    gateLabel,
    parts: { completeness, clarity, testability, traceability: traceScore },
    sections,
    flags,
    blockers: blockers.length,
    counts: {
      functional: spec.functionalRequirements.length,
      quality: spec.nonFunctionalRequirements.length,
      stories: spec.userStories.length,
      covered,
      openQuestions: spec.openQuestions.length,
      openConflicts: open.length,
    },
  };
}
