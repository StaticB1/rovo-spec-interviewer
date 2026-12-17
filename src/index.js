/**
 * Spec Interviewer for Rovo: the action handlers the agent calls.
 *
 *   find-workspace  list the Confluence spaces and Jira projects the user can use
 *   read-context    read a Jira issue or Confluence page to start an interview from
 *   publish-spec    write the spec to a Confluence page (created, or updated in place)
 *   create-stories  turn the spec into a Jira epic and stories
 *
 * Every call runs as the signed-in user (asUser), so the agent can only read and
 * write what that person already can. Handlers return a short plain object; Rovo
 * reads it and tells the user what happened. Errors come back as { ok: false,
 * error } with a plain sentence, never as a thrown stack.
 *
 * Developed by: Statotech Systems
 */
import api, { route } from '@forge/api';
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

export async function publishSpec(payload) {
  try {
    const spec = parseSpec(payload?.specJson);
    const here = contextRefs(payload);
    const spaceKey = String(payload?.spaceKey || here.spaceKey || '').trim();
    if (!spaceKey) return { ok: false, error: 'Which Confluence space should the spec go in? Give me its key.' };

    const space = await spaceByKey(spaceKey);
    const title = pageTitle(spec);
    const body = { representation: 'storage', value: toStorage(spec) };
    const existing = await pageByTitle(space.id, title);

    let page;
    if (existing) {
      const cur = await json(await asUser().requestConfluence(route`/wiki/api/v2/pages/${existing.id}`), 'Reading the spec page');
      page = await json(
        await asUser().requestConfluence(route`/wiki/api/v2/pages/${existing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            id: existing.id,
            status: 'current',
            title,
            body,
            version: { number: (cur.version?.number || 1) + 1, message: 'Updated by the Spec Interviewer agent' },
          }),
        }),
        'Updating the spec page',
      );
    } else {
      const parentId = String(payload?.parentPageId || '').trim() || undefined;
      page = await json(
        await asUser().requestConfluence(route`/wiki/api/v2/pages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ spaceId: space.id, status: 'current', title, parentId, body }),
        }),
        'Creating the spec page',
      );
    }
    const base = page._links?.base || `${await siteUrl()}/wiki`;
    const url = page._links?.webui ? `${base}${page._links.webui}` : '';
    return {
      ok: true,
      action: existing ? 'updated' : 'created',
      pageId: page.id,
      title,
      url,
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

export async function createStories(payload) {
  try {
    const spec = parseSpec(payload?.specJson);
    const here = contextRefs(payload);
    const projectKey = String(payload?.projectKey || here.projectKey || '').trim().toUpperCase();
    if (!projectKey) return { ok: false, error: 'Which Jira project should the stories go in? Give me its key.' };
    const specUrl = String(payload?.specPageUrl || '').trim() || undefined;

    const items = backlogItems(spec);
    if (!items.length) return { ok: false, error: 'The spec has no user stories or functional requirements yet.' };
    if (items.length > 49) items.length = 49;

    const project = await json(await asUser().requestJira(route`/rest/api/3/project/${projectKey}`), `Finding project ${projectKey}`);
    const types = project.issueTypes || [];
    const storyType = pickIssueType(types, ['Story', 'Task']);
    if (!storyType) return { ok: false, error: `Project ${projectKey} has no Story or Task issue type I can use.` };
    const epicType = pickIssueType(types, ['Epic']);
    const labels = ['spec-interviewer', label(spec.metadata.projectName)];
    const base = await siteUrl();

    let epic = null;
    if (epicType) {
      const made = await createIssues([
        {
          fields: {
            project: { id: project.id },
            issuetype: { id: epicType.id },
            summary: `${spec.metadata.projectName}: requirements`.slice(0, 250),
            description: epicDescription(spec, { specUrl }),
            labels,
          },
        },
      ]);
      epic = made.issues[0] || null;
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

    // Under the epic first; anything Jira refuses there (older company-managed
    // setups) is made again without the parent link rather than lost.
    const first = await createIssues(items.map((i) => update(i, true)));
    let created = first.issues.map((iss, n) => ({ ...iss, item: items[n] }));
    if (first.errors.length) {
      const failedIdx = new Set(first.errors.map((er) => er.failedElementNumber));
      const ok = [];
      let n = 0;
      items.forEach((item, i) => {
        if (!failedIdx.has(i)) ok.push({ ...first.issues[n++], item });
      });
      const retryItems = items.filter((_, i) => failedIdx.has(i));
      const second = await createIssues(retryItems.map((i) => update(i, false)));
      created = ok.concat(second.issues.map((iss, k) => ({ ...iss, item: retryItems[k], unlinked: true })));
      if (second.errors.length) {
        const msgs = second.errors.map((er) => JSON.stringify(er.elementErrors?.errors || er).slice(0, 200));
        return {
          ok: created.length > 0,
          error: `Jira refused ${second.errors.length} of ${items.length} stories: ${msgs.join('; ')}`,
          epic: epic && { key: epic.key, url: `${base}/browse/${epic.key}` },
          stories: created.map((c) => ({ key: c.key, summary: c.item.summary, url: `${base}/browse/${c.key}` })),
        };
      }
    }
    return {
      ok: true,
      project: projectKey,
      issueType: storyType.name,
      epic: epic && { key: epic.key, url: `${base}/browse/${epic.key}` },
      stories: created.map((c) => ({
        key: c.key,
        summary: c.item.summary,
        url: `${base}/browse/${c.key}`,
        ...(c.unlinked ? { note: 'not linked to the epic' } : {}),
      })),
    };
  } catch (e) {
    return fail(e);
  }
}
