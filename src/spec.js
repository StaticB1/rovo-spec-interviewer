/**
 * The requirements spec the Rovo agent builds during an interview, and how it is
 * written out: Confluence storage format for the spec page, Atlassian Document
 * Format (ADF) and issue payloads for the Jira stories.
 *
 * The spec covers what a Confluence page and a Jira backlog need. Pure functions only: no Forge APIs here, so they are tested
 * with node:test (test/spec.test.js).
 *
 * Developed by: Statotech Systems
 */

const MAX_TEXT = 2000;
const MAX_ITEMS = 60;

const str = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).slice(0, MAX_ITEMS) : []);
const objList = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, MAX_ITEMS) : []);
const oneOf = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

/**
 * Parse and clean the spec the agent passes as a JSON string. Unknown fields are
 * dropped, missing ones become empty, so a partly filled spec still publishes.
 * Throws a plain-language Error when the input is not JSON or has no project name.
 */
export function parseSpec(input) {
  let raw = input;
  if (typeof input === 'string') {
    const text = input.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error('The spec is not valid JSON. Send the whole spec object as JSON.');
    }
  }
  if (!raw || typeof raw !== 'object') throw new Error('The spec is empty.');

  const meta = raw.metadata || {};
  const es = raw.executiveSummary || {};
  const projectName = str(meta.projectName, 120);
  if (!projectName) throw new Error('The spec has no project name (metadata.projectName). Ask the stakeholder for one first.');

  const fr = objList(raw.functionalRequirements).map((r, i) => ({
    id: str(r.id, 20) || `FR-${String(i + 1).padStart(3, '0')}`,
    title: str(r.title, 200),
    priority: oneOf(r.priority, ['High', 'Medium', 'Low'], 'Medium'),
    description: str(r.description),
  })).filter((r) => r.title || r.description);

  const nfr = objList(raw.nonFunctionalRequirements).map((r, i) => ({
    id: str(r.id, 20) || `NFR-${String(i + 1).padStart(3, '0')}`,
    category: oneOf(r.category, ['Performance', 'Security', 'Usability', 'Scalability', 'Reliability', 'Other'], 'Other'),
    requirement: str(r.requirement, 300),
    detail: str(r.detail),
  })).filter((r) => r.requirement);

  const stories = objList(raw.userStories).map((s, i) => ({
    id: str(s.id, 20) || `US-${String(i + 1).padStart(3, '0')}`,
    role: str(s.role, 120),
    action: str(s.action, 400),
    benefit: str(s.benefit, 400),
    acceptanceCriteria: strList(s.acceptanceCriteria),
  })).filter((s) => s.action);

  return {
    metadata: { projectName, clientName: str(meta.clientName, 120) },
    executiveSummary: {
      overview: str(es.overview),
      goals: strList(es.goals),
      targetUsers: objList(es.targetUsers)
        .map((u) => ({ group: str(u.group, 120), description: str(u.description) }))
        .filter((u) => u.group),
    },
    functionalRequirements: fr,
    nonFunctionalRequirements: nfr,
    userStories: stories,
    business: { rules: strList(raw.business?.rules), compliance: strList(raw.business?.compliance) },
    constraints: strList(raw.constraints),
    assumptions: strList(raw.assumptions),
    successCriteria: strList(raw.successCriteria),
    dependencies: objList(raw.dependencies)
      .map((d) => ({ name: str(d.name, 120), type: oneOf(d.type, ['External', 'Internal'], 'External'), purpose: str(d.purpose) }))
      .filter((d) => d.name),
    openQuestions: strList(raw.openQuestions),
  };
}

/** Escape text for Confluence storage format (XHTML). */
export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ul = (items) => (items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
const section = (title, body) => (body ? `<h2>${esc(title)}</h2>${body}` : '');
const table = (head, rows) =>
  rows.length
    ? `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '';
const panel = (name, title, body) =>
  `<ac:structured-macro ac:name="${name}"><ac:parameter ac:name="title">${esc(title)}</ac:parameter><ac:rich-text-body>${body}</ac:rich-text-body></ac:structured-macro>`;

/** The page title for a spec. One page per project, updated in place. */
export function pageTitle(spec) {
  const client = spec.metadata.clientName ? ` (${spec.metadata.clientName})` : '';
  return `${spec.metadata.projectName}${client}: requirements`.slice(0, 255);
}

/** Render the spec as a Confluence page body (storage format). */
export function toStorage(spec, { when = new Date(), storyLinks = [] } = {}) {
  const es = spec.executiveSummary;
  const date = when.toISOString().slice(0, 10);
  const parts = [
    panel(
      'info',
      'Written by the Spec Interviewer agent',
      `<p>Captured in a Rovo interview and last written on ${esc(date)}. Edit this page freely; ask the agent to update it after another interview.</p>`,
    ),
    section('Overview', es.overview ? `<p>${esc(es.overview)}</p>` : ''),
    section('Goals', ul(es.goals)),
    section('Target users', table(['Group', 'Description'], es.targetUsers.map((u) => [u.group, u.description]))),
    section(
      'Functional requirements',
      table(['ID', 'Requirement', 'Priority', 'Description'], spec.functionalRequirements.map((r) => [r.id, r.title, r.priority, r.description])),
    ),
    section(
      'Non-functional requirements',
      table(['ID', 'Category', 'Requirement', 'Detail'], spec.nonFunctionalRequirements.map((r) => [r.id, r.category, r.requirement, r.detail])),
    ),
    section(
      'User stories',
      spec.userStories
        .map(
          (s) =>
            `<h3>${esc(s.id)}</h3><p>As ${esc(article(s.role || 'user'))}, I want to ${esc(s.action)}${
              s.benefit ? `, so that ${esc(s.benefit)}` : ''
            }.</p>${s.acceptanceCriteria.length ? `<p><strong>Acceptance criteria</strong></p>${ul(s.acceptanceCriteria)}` : ''}`,
        )
        .join(''),
    ),
    section('Business rules', ul(spec.business.rules)),
    section('Compliance', ul(spec.business.compliance)),
    section('Constraints', ul(spec.constraints)),
    section('Assumptions', ul(spec.assumptions)),
    section('Dependencies', table(['Name', 'Type', 'Purpose'], spec.dependencies.map((d) => [d.name, d.type, d.purpose]))),
    section('Success criteria', ul(spec.successCriteria)),
    spec.openQuestions.length ? panel('note', 'Open questions', ul(spec.openQuestions)) : '',
    storyLinks.length
      ? section('Jira backlog', `<ul>${storyLinks.map((l) => `<li><a href="${esc(l.url)}">${esc(l.key)}</a> ${esc(l.summary)}</li>`).join('')}</ul>`)
      : '',
  ];
  return parts.filter(Boolean).join('');
}

/** "a user", "an admin", leaves "the" and plurals alone. */
export function article(role) {
  const r = role.trim();
  if (/^(a|an|the)\s/i.test(r)) return r;
  return /^[aeiou]/i.test(r) ? `an ${r}` : `a ${r}`;
}

// ---- Atlassian Document Format (Jira descriptions) ----
const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const para = (...content) => ({ type: 'paragraph', content: content.filter((c) => c.text) });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [para(text(i))] })),
});

/** The work items a spec becomes: user stories, or the functional requirements when there are none. */
export function backlogItems(spec) {
  if (spec.userStories.length) {
    return spec.userStories.map((s) => ({
      ref: s.id,
      summary: storySummary(s),
      lines: [`As ${article(s.role || 'user')}, I want to ${s.action}${s.benefit ? `, so that ${s.benefit}` : ''}.`],
      criteria: s.acceptanceCriteria,
      priority: null,
    }));
  }
  return spec.functionalRequirements.map((r) => ({
    ref: r.id,
    summary: `${r.id}: ${r.title || r.description}`.slice(0, 250),
    lines: r.description ? [r.description] : [],
    criteria: [],
    priority: r.priority,
  }));
}

function storySummary(s) {
  const action = s.action.replace(/[.\s]+$/, '');
  const who = s.role ? `${s.role[0].toUpperCase()}${s.role.slice(1)}` : 'User';
  return `${s.id}: ${who} can ${action}`.slice(0, 250);
}

/** ADF description for one backlog item. */
export function itemDescription(item, { specUrl, projectName } = {}) {
  const content = item.lines.map((l) => para(text(l)));
  if (item.criteria.length) {
    content.push(para(text('Acceptance criteria', [{ type: 'strong' }])));
    content.push(bullets(item.criteria));
  }
  if (item.priority) content.push(para(text(`Priority in the spec: ${item.priority}`)));
  const from = projectName ? `From the ${projectName} requirements` : 'From the requirements spec';
  content.push(
    specUrl
      ? para(text(`${from}: `), text('spec page', [{ type: 'link', attrs: { href: specUrl } }]), text(` (${item.ref}).`))
      : para(text(`${from} (${item.ref}).`)),
  );
  return { type: 'doc', version: 1, content };
}

/** ADF description for the epic that holds the stories. */
export function epicDescription(spec, { specUrl } = {}) {
  const content = [];
  if (spec.executiveSummary.overview) content.push(para(text(spec.executiveSummary.overview)));
  if (spec.executiveSummary.goals.length) {
    content.push(para(text('Goals', [{ type: 'strong' }])));
    content.push(bullets(spec.executiveSummary.goals));
  }
  if (specUrl) content.push(para(text('Full spec: '), text(specUrl, [{ type: 'link', attrs: { href: specUrl } }])));
  if (!content.length) content.push(para(text(`Requirements for ${spec.metadata.projectName}.`)));
  return { type: 'doc', version: 1, content };
}

/** Pick an issue type by name from Jira's list, in order of preference; null if none match. */
export function pickIssueType(types, names) {
  const usable = (types || []).filter((t) => t && !t.subtask);
  for (const n of names) {
    const hit = usable.find((t) => String(t.name).toLowerCase() === n.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/** A label Jira accepts: no spaces, at most 255 characters. */
export function label(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'requirements';
}
