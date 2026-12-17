/**
 * Where specs live between interviews.
 *
 * Jira and Confluence are separate installations of the app, and each has its
 * own key-value store. So every record is kept in the local store AND mirrored,
 * gzipped, as an app property on the things both products can reach: the spec
 * page in Confluence, and the issue the interview started from and the epic in
 * Jira. A lookup takes whichever copy is newest and caches it locally, so a
 * stakeholder interviewed from Confluence and one interviewed from Jira update
 * the same spec.
 *
 *   spec:<id>       the record (spec, stakeholders, history, Jira keys, page)
 *   issue:<KEY>     record id for an issue (anchor, epic, each story)
 *   page:<pageId>   record id for the spec page
 *
 * Developed by: Statotech Systems
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { label } from './spec.js';

const PROP = 'spec-interviewer';

export const specId = (projectName) => label(projectName);

const pack = (rec) => ({ v: 1, id: rec.id, updatedAt: rec.updatedAt, z: gzipSync(Buffer.from(JSON.stringify(rec))).toString('base64') });
const unpack = (val) => {
  try {
    return val?.z ? JSON.parse(gunzipSync(Buffer.from(val.z, 'base64')).toString('utf8')) : null;
  } catch {
    return null;
  }
};

// app first; the signed-in user if the app user cannot see the page or issue
async function call(product, path, init) {
  const fn = product === 'jira' ? 'requestJira' : 'requestConfluence';
  let res = await api.asApp()[fn](path, init);
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    try {
      const alt = await api.asUser()[fn](path, init);
      if (alt.ok || alt.status !== 404) res = alt;
    } catch {
      /* no user in this context */
    }
  }
  return res;
}

async function readPageProp(pageId) {
  const res = await call('confluence', route`/wiki/api/v2/pages/${pageId}/properties?key=${PROP}`);
  if (!res.ok) return null;
  const p = (await res.json()).results?.[0];
  return p ? { rec: unpack(p.value), propId: p.id, version: p.version?.number || 1 } : null;
}

async function writePageProp(pageId, rec) {
  const cur = await readPageProp(pageId);
  const body = cur?.propId
    ? { key: PROP, value: pack(rec), version: { number: cur.version + 1, message: 'Spec Interviewer' } }
    : { key: PROP, value: pack(rec) };
  const res = await call(
    'confluence',
    cur?.propId ? route`/wiki/api/v2/pages/${pageId}/properties/${cur.propId}` : route`/wiki/api/v2/pages/${pageId}/properties`,
    { method: cur?.propId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) },
  );
  if (!res.ok) console.warn('page property', pageId, res.status, (await res.text()).slice(0, 200));
}

async function readIssueProp(key) {
  const res = await call('jira', route`/rest/api/3/issue/${key}/properties/${PROP}`);
  if (!res.ok) return null;
  return unpack((await res.json()).value);
}

async function writeIssueProp(key, rec) {
  const res = await call('jira', route`/rest/api/3/issue/${key}/properties/${PROP}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pack(rec)),
  });
  if (!res.ok) console.warn('issue property', key, res.status);
}

/** A story's epic, where the mirrored record sits. */
async function parentKey(key) {
  const res = await call('jira', route`/rest/api/3/issue/${key}?fields=parent`);
  return res.ok ? (await res.json()).fields?.parent?.key || null : null;
}

/** The epic made for a project, found by the labels create-stories puts on it. */
async function epicByName(projectName) {
  const res = await call('jira', route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: `labels = "spec-interviewer" AND labels = "${label(projectName)}" AND issuetype = Epic ORDER BY created DESC`, fields: ['summary'], maxResults: 1 }),
  });
  return res.ok ? (await res.json()).issues?.[0]?.key || null : null;
}

export async function getRecord(id) {
  return id ? (await kvs.get(`spec:${id}`)) || null : null;
}

async function indexAll(rec) {
  const keys = [rec.issues?.anchor, rec.issues?.epic?.key, ...Object.values(rec.issues?.map || {}).flat()].filter(Boolean);
  await Promise.all(keys.map((k) => kvs.set(`issue:${String(k).toUpperCase()}`, rec.id)));
  if (rec.page?.id) await kvs.set(`page:${rec.page.id}`, rec.id);
}

/** Save locally, then mirror to the page and the Jira issues so the other product sees it. */
export async function putRecord(record) {
  await kvs.set(`spec:${record.id}`, record);
  const jobs = [];
  if (record.page?.id) jobs.push(writePageProp(record.page.id, record));
  for (const k of new Set([record.issues?.anchor, record.issues?.epic?.key].filter(Boolean))) jobs.push(writeIssueProp(k, record));
  await Promise.all(jobs.map((j) => j.catch((e) => console.warn('mirror', e.message))));
}

export async function indexIssue(key, id) {
  if (key && id) await kvs.set(`issue:${String(key).toUpperCase()}`, id);
}

export async function indexPage(pageId, id) {
  if (pageId && id) await kvs.set(`page:${pageId}`, id);
}

async function localFind({ projectName, issueKey, pageId }) {
  if (projectName) {
    const r = await getRecord(specId(projectName));
    if (r) return r;
  }
  if (issueKey) {
    const id = await kvs.get(`issue:${String(issueKey).toUpperCase()}`);
    if (id) return getRecord(id);
  }
  if (pageId) {
    const id = await kvs.get(`page:${pageId}`);
    if (id) return getRecord(id);
  }
  return null;
}

/**
 * Find a record by project name, issue key or page id: the local copy, or a
 * newer mirror on the page or the Jira issues.
 */
export async function findRecord({ projectName, issueKey, pageId } = {}) {
  const local = await localFind({ projectName, issueKey, pageId });
  const reads = [];
  const pid = pageId || local?.page?.id;
  if (pid) reads.push(readPageProp(pid).then((x) => x?.rec));
  const issues = new Set([issueKey, local?.issues?.anchor, local?.issues?.epic?.key].filter(Boolean).map((k) => String(k).toUpperCase()));
  for (const k of issues) reads.push(readIssueProp(k));
  if (issueKey && !local) reads.push(parentKey(issueKey).then((p) => (p ? readIssueProp(p) : null)));
  if (projectName && !local) reads.push(epicByName(projectName).then((k) => (k ? readIssueProp(k) : null)));

  const remotes = (await Promise.all(reads.map((p) => p.catch(() => null)))).filter((r) => r?.id && r?.spec);
  let best = local;
  for (const r of remotes) {
    if (local && r.id !== local.id) continue;
    if (!best || String(r.updatedAt || '') > String(best.updatedAt || '')) best = r;
  }
  if (best && best !== local) {
    await kvs.set(`spec:${best.id}`, best);
    await indexAll(best);
  }
  return best;
}
