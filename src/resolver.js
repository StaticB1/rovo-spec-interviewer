/**
 * Back end for the Jira issue panel and the Confluence byline view.
 * Reads the shared spec from the key-value store and Jira's live status for
 * the stories made from it. Everything is computed here; the screens only draw.
 *
 * Developed by: Statotech Systems
 */
import ResolverModule from '@forge/resolver';
import api, { route } from '@forge/api';
import { findRecord } from './store.js';
import { readiness, traceability } from './readiness.js';

// @forge/resolver is CommonJS; in an ES module its class sits on .default.
const Resolver = ResolverModule.default || ResolverModule;
const resolver = new Resolver();

async function jiraJson(path, init) {
  const res = await api.asUser().requestJira(path, init);
  return res.ok ? res.json() : null;
}

async function statuses(keys) {
  if (!keys.length) return {};
  const j = await jiraJson(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: `key in (${keys.slice(0, 100).join(',')})`, fields: ['status'], maxResults: 100 }),
  });
  const out = {};
  for (const i of j?.issues || []) {
    out[i.key] = { name: i.fields?.status?.name || '', category: i.fields?.status?.statusCategory?.key || 'new' };
  }
  return out;
}

resolver.define('getView', async ({ context }) => {
  const ext = context?.extension || {};
  const issueKey = ext.issue?.key || null;
  const pageId = ext.content?.id || null;
  const rec = await findRecord({ issueKey, pageId });

  let summary = '';
  if (issueKey && !rec?.spec) {
    const iss = await jiraJson(route`/rest/api/3/issue/${issueKey}?fields=summary`);
    summary = iss?.fields?.summary || '';
  }
  const moduleKey = context?.moduleKey || '';
  if (!rec?.spec) return { found: false, moduleKey, where: issueKey ? 'jira' : 'confluence', issueKey, summary };

  const spec = rec.spec;
  const r = readiness(spec, { stakeholders: rec.stakeholders?.length || 0 });
  const map = rec.issues?.map || {};
  const trace = traceability(spec, map);
  const keys = [...new Set(trace.flatMap((t) => t.issueKeys))];
  const live = await statuses(keys).catch(() => ({}));
  const roles = Object.fromEntries((rec.stakeholders || []).map((s) => [s.name.toLowerCase(), s.role]));

  // Is the open issue one of the stories made from this spec?
  let thisIssue = null;
  if (issueKey) {
    const ref = Object.keys(map).find((k) => (map[k] || []).includes(issueKey));
    if (ref) {
      const story = spec.userStories.find((s) => s.id === ref);
      const reqs = trace.filter((t) => t.storyIds.includes(ref)).map((t) => `${t.id} ${t.title}`);
      thisIssue = { ref, story: story ? `As a ${story.role}, I want to ${story.action}` : '', requirements: reqs };
    } else if (rec.issues?.epic?.key === issueKey) thisIssue = { ref: 'epic', requirements: [] };
  }

  const origin = (u) => {
    try {
      return new URL(u).origin;
    } catch {
      return '';
    }
  };
  const base = origin(rec.issues?.epic?.url) || origin(rec.page?.url) || context?.siteUrl || '';

  return {
    found: true,
    moduleKey,
    base,
    where: issueKey ? 'jira' : 'confluence',
    issueKey,
    projectName: spec.metadata.projectName,
    readiness: {
      score: r.score,
      gate: r.gate,
      gateLabel: r.gateLabel,
      parts: r.parts,
      sections: r.sections,
      flags: r.flags.slice(0, 6),
      counts: r.counts,
    },
    conflicts: (spec.conflicts || []).map((c) => ({
      ...c,
      positions: c.positions.map((p) => ({ ...p, role: roles[String(p.stakeholder).toLowerCase()] || '' })),
    })),
    stakeholders: (rec.stakeholders || []).map((s) => ({ name: s.name, role: s.role, interviews: s.interviews, lastAt: s.lastAt })),
    trace: trace.map((t) => ({ ...t, live: t.issueKeys.map((k) => ({ key: k, ...(live[k] || { name: '', category: 'new' }) })) })),
    thisIssue,
    page: rec.page ? { url: rec.page.url, title: rec.page.title } : null,
    epic: rec.issues?.epic || null,
    updatedAt: rec.updatedAt,
  };
});

export const handler = resolver.getDefinitions();
