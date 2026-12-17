/**
 * Spec Interviewer for Rovo: the action handlers the agent calls.
 *
 *   find-workspace    list the Confluence spaces and Jira projects the user can use
 *   read-context      read a Jira issue or Confluence page to start an interview from
 *   load-spec         the shared spec so far: who was interviewed, disagreements, readiness
 *   save-interview    merge one stakeholder's answers into the shared spec
 *   review-readiness  the readiness score and the fix list, worked out by code
 *   publish-spec      write the spec to a Confluence page (created, or updated in place)
 *   create-stories    turn the spec into a Jira epic and stories, skipping duplicates
 *
 * Every call runs as the signed-in user (asUser), so the agent can only read and
 * write what that person already can. Handlers return a short plain object; Rovo
 * reads it and tells the user what happened. Errors come back as { ok: false,
 * error } with a plain sentence, never as a thrown stack.
 *
 * Developed by: Statotech Systems
 */
import api, { route } from '@forge/api';
import { readiness, traceability } from './readiness.js';
import { newRecord, mergeInterview } from './merge.js';
import { specId, getRecord, putRecord, findRecord, indexIssue, indexPage } from './store.js';
import {
  parseSpec,
  toStorage,
  pageTitle,
  backlogItems,
  itemDescription,
  epicDescription,
  pickIssueType,
  label,
} from './spec.js';

const asUser = () => api.asUser();

async function json(res, what) {
  const body = await res.text();
  if (!res.ok) {
    let detail = body.slice(0, 300);
    try {
      const j = JSON.parse(body);
      detail = j.message || (j.errorMessages || []).join('; ') || JSON.stringify(j.errors || j).slice(0, 300);
    } catch {
      /* keep the raw text */
    }
    const err = new Error(`${what} failed (${res.status}): ${detail}`);
    err.status = res.status;
    throw err;
  }
  return body ? JSON.parse(body) : {};
}

const fail = (e) => {
  console.error(e);
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
};

/** Where the agent is being used from: Rovo passes the page or issue in context. */
function contextRefs(payload) {
  const c = payload?.context || {};
  return {
    issueKey: c.jira?.issueKey || c.jira?.issue?.key || null,
    pageId: c.confluence?.contentId || c.confluence?.content?.id || null,
    spaceKey: c.confluence?.spaceKey || c.confluence?.space?.key || null,
    projectKey: c.jira?.projectKey || c.jira?.project?.key || null,
  };
}

let siteBase;
async function siteUrl() {
  if (siteBase) return siteBase;
  try {
    const info = await json(await asUser().requestJira(route`/rest/api/3/serverInfo`), 'Reading the site');
    siteBase = String(info.baseUrl || '').replace(/\/$/, '');
  } catch {
    siteBase = '';
  }
  return siteBase;
}

// ---------------------------------------------------------------- shared spec helpers
const short = (r) => ({
  score: r.score,
  gate: r.gate,
  gateLabel: r.gateLabel,
  parts: r.parts,
  missingSections: r.sections.filter((x) => !x.done).map((x) => x.label),
  fixList: r.flags.slice(0, 8).map((f) => `${f.severity}: ${f.ref}: ${f.message}${f.quote ? ` ("${f.quote}")` : ''}`),
  counts: r.counts,
});
const openConflicts = (spec) =>
  (spec?.conflicts || [])
    .filter((c) => c.status === 'open')
    .map((c) => ({ id: c.id, topic: c.topic, ref: c.ref || undefined, positions: c.positions }));

async function locate(payload) {
  const here = contextRefs(payload);
  const projectName = String(payload?.projectName || '').trim();
  return findRecord({ projectName, issueKey: String(payload?.issueKey || here.issueKey || '').trim(), pageId: here.pageId });
}

/** Re-render the spec page from the record (keeps the page title). */
async function renderPage(record, { spaceKey, parentPageId } = {}) {
  const spec = record.spec;
  const r = readiness(spec, { stakeholders: record.stakeholders?.length || 0 });
  const trace = traceability(spec, record.issues?.map || {});
  const body = {
    representation: 'storage',
    value: toStorage(spec, { stakeholders: record.stakeholders, readiness: r, trace: Object.keys(record.issues?.map || {}).length ? trace : [] }),
  };
  const title = record.page?.title || pageTitle(spec);
  let existing = record.page?.id ? { id: record.page.id } : null;
  let space = null;
  if (!existing) {
    if (!spaceKey) throw new Error('Which Confluence space should the spec go in? Give me its key.');
    space = await spaceByKey(spaceKey);
    existing = await pageByTitle(space.id, title);
  }
  let page;
  if (existing) {
    const cur = await json(await asUser().requestConfluence(route`/wiki/api/v2/pages/${existing.id}`), 'Reading the spec page');
    page = await json(
      await asUser().requestConfluence(route`/wiki/api/v2/pages/${existing.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: existing.id, status: 'current', title: cur.title || title, body, version: { number: (cur.version?.number || 1) + 1, message: 'Updated by the Spec Interviewer agent' } }),
      }),
      'Updating the spec page',
    );
  } else {
    page = await json(
      await asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ spaceId: space.id, status: 'current', title, parentId: String(parentPageId || '').trim() || undefined, body }),
      }),
      'Creating the spec page',
    );
  }
  const base = page._links?.base || `${await siteUrl()}/wiki`;
  const url = page._links?.webui ? `${base}${page._links.webui}` : record.page?.url || '';
  record.page = { id: page.id, title: page.title || title, url, spaceKey: spaceKey || record.page?.spaceKey || '' };
  await indexPage(page.id, record.id);
  return { created: !existing, page: record.page, readiness: r, trace };
}

// ---------------------------------------------------------------- find-workspace
export async function findWorkspace(payload) {
  try {
    const here = contextRefs(payload);
    const [spaces, projects] = await Promise.all([
      asUser()
        .requestConfluence(route`/wiki/api/v2/spaces?limit=50&type=global&status=current`)
        .then((r) => json(r, 'Listing Confluence spaces'))
        .then((j) => (j.results || []).map((s) => ({ key: s.key, name: s.name })))
        .catch((e) => ({ error: e.message })),
      asUser()
        .requestJira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`)
        .then((r) => json(r, 'Listing Jira projects'))
        .then((j) => (j.values || []).map((p) => ({ key: p.key, name: p.name, style: p.style })))
        .catch((e) => ({ error: e.message })),
    ]);
    return { ok: true, current: here, confluenceSpaces: spaces, jiraProjects: projects };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- read-context
const adfToText = (node) => {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfToText).join(node.type === 'doc' ? '\n' : '');
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type) ? `${inner}\n` : inner;
};
const htmlToText = (html) =>
  String(html || '')
    .replace(/<(br|\/p|\/li|\/h\d|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export async function readContext(payload) {
  try {
    const here = contextRefs(payload);
    const issueKey = String(payload?.issueKey || here.issueKey || '').trim();
    const pageId = String(payload?.pageId || here.pageId || '').trim();
    if (!issueKey && !pageId) {
      return { ok: false, error: 'Tell me a Jira issue key (like ABC-12) or a Confluence page id to read.' };
    }
    if (issueKey) {
      const j = await json(
        await asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,issuetype,status,project`),
        `Reading ${issueKey}`,
      );
      return {
        ok: true,
        kind: 'jira-issue',
        key: j.key,
        project: j.fields?.project?.key,
        type: j.fields?.issuetype?.name,
        status: j.fields?.status?.name,
        summary: j.fields?.summary,
        description: adfToText(j.fields?.description).trim().slice(0, 8000),
      };
    }
    const p = await json(
      await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`),
      `Reading page ${pageId}`,
    );
    return {
      ok: true,
      kind: 'confluence-page',
      id: p.id,
      title: p.title,
      spaceId: p.spaceId,
      text: htmlToText(p.body?.storage?.value).slice(0, 8000),
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- publish-spec
async function spaceByKey(key) {
  const j = await json(await asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${key}`), `Finding space ${key}`);
  const s = (j.results || [])[0];
  if (!s) throw new Error(`There is no Confluence space with key ${key} that you can see.`);
  return s;
}

async function pageByTitle(spaceId, title) {
  const j = await json(
    await asUser().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&limit=1`),
    'Looking for an existing spec page',
  );
  return (j.results || [])[0] || null;
}

// ---------------------------------------------------------------- load-spec
export async function loadSpec(payload) {
  try {
    const rec = await locate(payload);
    if (!rec?.spec) {
      return { ok: true, found: false, note: 'No shared spec yet for this project. Start a new interview; save-interview will create it.' };
    }
    return {
      ok: true,
      found: true,
      projectName: rec.spec.metadata.projectName,
      stakeholders: rec.stakeholders.map((s) => ({ name: s.name, role: s.role, interviews: s.interviews })),
      openDisagreements: openConflicts(rec.spec),
      readiness: short(readiness(rec.spec, { stakeholders: rec.stakeholders?.length || 0 })),
      page: rec.page?.url || null,
      epic: rec.issues?.epic || null,
      spec: rec.spec,
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- save-interview
export async function saveInterview(payload) {
  try {
    const incoming = parseSpec(payload?.specJson);
    const who = { name: String(payload?.stakeholderName || '').trim() || 'Stakeholder', role: String(payload?.stakeholderRole || '').trim() };
    const here = contextRefs(payload);
    const id = specId(incoming.metadata.projectName);
    const now = new Date().toISOString();
    const found = await findRecord({ projectName: incoming.metadata.projectName, issueKey: here.issueKey, pageId: here.pageId });
    const before = (found?.id === id ? found : await getRecord(id)) || newRecord(id, now);
    const { record, summary } = mergeInterview(before, incoming, who, now);
    if (here.issueKey && !record.issues.anchor) record.issues.anchor = here.issueKey.toUpperCase();
    await putRecord(record);
    if (here.issueKey) await indexIssue(here.issueKey, id);
    if (here.pageId && !record.page) await indexPage(here.pageId, id);
    const r = readiness(record.spec, { stakeholders: record.stakeholders?.length || 0 });
    const conflicts = record.spec.conflicts || [];
    return {
      ok: true,
      projectName: record.spec.metadata.projectName,
      savedFor: who,
      added: summary.added,
      refined: summary.refined,
      newDisagreements: conflicts.filter((c) => summary.disagreements.includes(c.id)),
      settled: conflicts.filter((c) => summary.settled.includes(c.id)).map((c) => ({ id: c.id, topic: c.topic, resolution: c.resolution })),
      stakeholders: record.stakeholders.map((s) => `${s.name}${s.role ? ` (${s.role})` : ''}`),
      readiness: short(r),
      note: 'The Jira issue panel and the Confluence byline show this spec live.',
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- review-readiness
export async function reviewReadiness(payload) {
  try {
    const rec = await locate(payload);
    if (!rec?.spec) return { ok: false, error: 'There is no saved spec for this project yet. Save an interview first.' };
    const r = readiness(rec.spec, { stakeholders: rec.stakeholders?.length || 0 });
    const trace = traceability(rec.spec, rec.issues?.map || {});
    return {
      ok: true,
      projectName: rec.spec.metadata.projectName,
      score: r.score,
      gate: r.gate,
      gateLabel: r.gateLabel,
      parts: r.parts,
      sections: r.sections,
      flags: r.flags.slice(0, 15),
      openDisagreements: openConflicts(rec.spec),
      coverage: `${trace.filter((t) => t.storyIds.length).length} of ${trace.length} functional requirements have a user story`,
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- publish-spec
/** The record to publish: the saved one, with any spec sent along merged in first. */
async function recordFor(payload) {
  let rec = await locate(payload);
  if (payload?.specJson) {
    const incoming = parseSpec(payload.specJson);
    const id = specId(incoming.metadata.projectName);
    const now = new Date().toISOString();
    rec = rec && rec.id === id ? rec : (await findRecord({ projectName: incoming.metadata.projectName })) || newRecord(id, now);
    rec = mergeInterview(rec, incoming, { name: String(payload?.stakeholderName || '').trim() || 'Stakeholder', role: String(payload?.stakeholderRole || '').trim() }, now).record;
    await putRecord(rec);
  }
  return rec?.spec ? rec : null;
}

export async function publishSpec(payload) {
  try {
    const rec = await recordFor(payload);
    if (!rec) return { ok: false, error: 'There is no saved spec for this project yet. Save the interview first (save-interview).' };
    const here = contextRefs(payload);
    const spaceKey = String(payload?.spaceKey || rec.page?.spaceKey || here.spaceKey || '').trim();
    const out = await renderPage(rec, { spaceKey, parentPageId: payload?.parentPageId });
    rec.updatedAt = new Date().toISOString();
    await putRecord(rec);
    const spec = rec.spec;
    return {
      ok: true,
      action: out.created ? 'created' : 'updated',
      pageId: out.page.id,
      title: out.page.title,
      url: out.page.url,
      readiness: short(out.readiness),
      openDisagreements: openConflicts(spec),
      counts: {
        functional: spec.functionalRequirements.length,
        nonFunctional: spec.nonFunctionalRequirements.length,
        userStories: spec.userStories.length,
        openQuestions: spec.openQuestions.length,
      },
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- create-stories
async function createIssues(issueUpdates) {
  const res = await asUser().requestJira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ issueUpdates }),
  });
  const body = await res.text();
  const j = body ? JSON.parse(body) : {};
  if (!res.ok && !j.issues) throw new Error(`Creating issues failed (${res.status}): ${body.slice(0, 300)}`);
  return { issues: j.issues || [], errors: j.errors || [] };
}

const sigWords = (t) =>
  String(t || '')
    .toLowerCase()
    .replace(/^[a-z]+-\d+:\s*/, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !['should', 'must', 'with', 'that', 'their', 'from', 'customer', 'user'].includes(w));

/** Existing issues in the project that look like this item (shared significant words). */
async function lookalike(projectKey, item, ownKeys) {
  const w = sigWords(item.summary);
  if (w.length < 2) return null;
  const jql = `project = "${projectKey}" AND summary ~ "${w.slice(0, 4).join(' ')}" ORDER BY created DESC`;
  try {
    const j = await json(
      await asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ jql, fields: ['summary'], maxResults: 5 }),
      }),
      'Looking for duplicates',
    );
    const mine = new Set(w);
    for (const iss of j.issues || []) {
      if (ownKeys.has(iss.key)) continue;
      const theirs = new Set(sigWords(iss.fields?.summary));
      const shared = [...mine].filter((x) => theirs.has(x)).length;
      const sim = shared / Math.max(1, Math.min(mine.size, theirs.size));
      if (sim >= 0.6 && shared >= 2) return { key: iss.key, summary: iss.fields?.summary };
    }
  } catch (e) {
    console.warn(e.message);
  }
  return null;
}

export async function createStories(payload) {
  try {
    const rec = await recordFor(payload);
    if (!rec) return { ok: false, error: 'There is no saved spec for this project yet. Save the interview first (save-interview).' };
    const spec = rec.spec;
    const here = contextRefs(payload);
    const projectKey = String(payload?.projectKey || here.projectKey || '').trim().toUpperCase();
    if (!projectKey) return { ok: false, error: 'Which Jira project should the stories go in? Give me its key.' };

    const open = openConflicts(spec);
    const override = /^(yes|true|confirmed?)$/i.test(String(payload?.override || '').trim());
    if (open.length && !override) {
      return {
        ok: false,
        gate: 'blocked',
        error: `Not created: ${open.length} disagreement${open.length > 1 ? 's are' : ' is'} still open (${open.map((c) => c.topic).join('; ')}). Settle ${open.length > 1 ? 'them' : 'it'} first, or ask the owner to confirm creating the stories anyway and call again with override "yes".`,
        openDisagreements: open,
      };
    }

    rec.issues = rec.issues || { anchor: null, epic: null, map: {} };
    const map = rec.issues.map;
    const all = backlogItems(spec);
    const fresh = all.filter((i) => !map[i.ref]?.length);
    if (!fresh.length && rec.issues.epic) {
      return { ok: true, note: 'Every story in the spec is already in Jira.', epic: rec.issues.epic, stories: Object.entries(map).map(([ref, keys]) => ({ ref, keys })) };
    }
    if (fresh.length > 49) fresh.length = 49;

    const project = await json(await asUser().requestJira(route`/rest/api/3/project/${projectKey}`), `Finding project ${projectKey}`);
    const types = project.issueTypes || [];
    const storyType = pickIssueType(types, ['Story', 'Task']);
    if (!storyType) return { ok: false, error: `Project ${projectKey} has no Story or Task issue type I can use.` };
    const epicType = pickIssueType(types, ['Epic']);
    const labels = ['spec-interviewer', label(spec.metadata.projectName)];
    const base = await siteUrl();
    const specUrl = String(payload?.specPageUrl || rec.page?.url || '').trim() || undefined;

    // duplicates: link the requirement to the existing issue instead of making another
    const ownKeys = new Set(Object.values(map).flat().concat(rec.issues.epic ? [rec.issues.epic.key] : []));
    const duplicates = [];
    const toCreate = [];
    for (const item of fresh) {
      const dup = await lookalike(projectKey, item, ownKeys);
      if (dup) {
        duplicates.push({ ref: item.ref, summary: item.summary, existing: dup.key, existingSummary: dup.summary, url: `${base}/browse/${dup.key}` });
        map[item.ref] = [dup.key];
      } else toCreate.push(item);
    }

    let epic = rec.issues.epic;
    if (!epic && epicType && toCreate.length) {
      const made = await createIssues([
        { fields: { project: { id: project.id }, issuetype: { id: epicType.id }, summary: `${spec.metadata.projectName}: requirements`.slice(0, 250), description: epicDescription(spec, { specUrl }), labels } },
      ]);
      epic = made.issues[0] ? { key: made.issues[0].key, url: `${base}/browse/${made.issues[0].key}` } : null;
      rec.issues.epic = epic;
    }

    const update = (item, withParent) => ({
      fields: {
        project: { id: project.id },
        issuetype: { id: storyType.id },
        summary: item.summary,
        description: itemDescription(item, { specUrl, projectName: spec.metadata.projectName }),
        labels,
        ...(withParent && epic ? { parent: { key: epic.key } } : {}),
      },
    });

    let created = [];
    let refused = [];
    if (toCreate.length) {
      // Under the epic first; anything Jira refuses there is made again without the parent link.
      const first = await createIssues(toCreate.map((i) => update(i, true)));
      const failedIdx = new Set(first.errors.map((er) => er.failedElementNumber));
      let n = 0;
      toCreate.forEach((item, i) => {
        if (!failedIdx.has(i)) created.push({ ...first.issues[n++], item });
      });
      const retryItems = toCreate.filter((_, i) => failedIdx.has(i));
      if (retryItems.length) {
        const second = await createIssues(retryItems.map((i) => update(i, false)));
        created = created.concat(second.issues.map((iss, k) => ({ ...iss, item: retryItems[k], unlinked: true })));
        refused = second.errors.map((er) => JSON.stringify(er.elementErrors?.errors || er).slice(0, 200));
      }
    }
    for (const c of created) map[c.item.ref] = [c.key];
    for (const k of [epic?.key, ...created.map((c) => c.key), ...duplicates.map((d) => d.existing)]) await indexIssue(k, rec.id);

    let pageNote = 'Publish the spec to add the traceability table to its page.';
    if (rec.page?.id) {
      try {
        await renderPage(rec);
        pageNote = 'The spec page now has a traceability table with live Jira status.';
      } catch (e) {
        pageNote = `The stories exist, but updating the spec page failed: ${e.message}`;
      }
    }
    rec.updatedAt = new Date().toISOString();
    await putRecord(rec);
    const trace = traceability(spec, map);
    return {
      ok: refused.length === 0,
      ...(refused.length ? { error: `Jira refused ${refused.length} stories: ${refused.join('; ')}` } : {}),
      project: projectKey,
      issueType: storyType.name,
      epic,
      stories: created.map((c) => ({ ref: c.item.ref, key: c.key, summary: c.item.summary, url: `${base}/browse/${c.key}`, ...(c.unlinked ? { note: 'not linked to the epic' } : {}) })),
      duplicatesLinked: duplicates,
      coverage: `${trace.filter((t) => t.issueKeys.length).length} of ${trace.length} functional requirements are in Jira`,
      page: pageNote,
    };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- Confluence byline title
export async function bylineProps(payload) {
  try {
    const pageId = payload?.extension?.content?.id || payload?.context?.extension?.content?.id || payload?.contentId;
    const rec = await findRecord({ pageId });
    if (!rec?.spec) return { title: 'Spec Interviewer' };
    const r = readiness(rec.spec, { stakeholders: rec.stakeholders?.length || 0 });
    const open = openConflicts(rec.spec).length;
    return { title: open ? `Spec ${r.score} · ${open} to settle` : `Spec ${r.score} · ${r.gateLabel}`, tooltip: 'Open the spec readiness view' };
  } catch (e) {
    console.error(e);
    return { title: 'Spec Interviewer' };
  }
}
