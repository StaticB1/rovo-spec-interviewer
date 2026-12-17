/**
 * Several stakeholders, one spec. Each interview is merged into the stored spec:
 * new items are added with the stakeholder's name, a person may refine what they
 * said themselves, and a change to what someone else said becomes a disagreement
 * to settle instead of being overwritten. Nothing is deleted by a merge.
 * Pure functions only (tested in test/merge.test.js).
 *
 * Developed by: Statotech Systems
 */

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const union = (a = [], b = []) => {
  const seen = new Set(a.map(norm));
  return a.concat(b.filter((x) => x && !seen.has(norm(x)) && seen.add(norm(x))));
};

const LISTS = {
  functionalRequirements: (r) => `${r.title}. ${r.description}`,
  nonFunctionalRequirements: (r) => `${r.requirement}. ${r.detail}`,
  userStories: (u) => `${u.action}. ${u.acceptanceCriteria.join('; ')}`,
};
const label = (list, item) =>
  list === 'functionalRequirements' ? item.title || item.description : list === 'nonFunctionalRequirements' ? item.requirement : item.action;

/** The words where two versions differ, with a little context: "…within 30 days of…" */
export function gist(a, b, context = 3) {
  const A = String(a || '').split(/\s+/).filter(Boolean);
  const B = String(b || '').split(/\s+/).filter(Boolean);
  const same = (x, y) => norm(x) === norm(y);
  let pre = 0;
  while (pre < A.length && pre < B.length && same(A[pre], B[pre])) pre += 1;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && same(A[A.length - 1 - suf], B[B.length - 1 - suf])) suf += 1;
  const cut = (W) => {
    const from = Math.max(0, pre - context);
    const to = Math.min(W.length, W.length - suf + context);
    const mid = W.slice(from, to).join(' ');
    return `${from > 0 ? '…' : ''}${mid}${to < W.length ? '…' : ''}`;
  };
  return A.length + B.length > 24 ? [cut(A), cut(B)] : [A.join(' '), B.join(' ')];
}

// The same rule said differently: "within 30 days of delivery" vs "within 14 days from delivery".
// Compares the words that carry meaning, without numbers or filler.
const FILLER = new Set(['the', 'are', 'is', 'be', 'been', 'only', 'must', 'should', 'will', 'can', 'may', 'of', 'from', 'within', 'after', 'before', 'for', 'to', 'and', 'or', 'by', 'on', 'in', 'at', 'up', 'than', 'any', 'all']);
const VAGUE = new Set(['set', 'certain', 'fixed', 'agreed', 'given', 'limited', 'some', 'period', 'time', 'window', 'number', 'amount']);
const ruleWords = (t) =>
  new Set(
    norm(t)
      .split(' ')
      .filter((w) => w && !/\d/.test(w) && !FILLER.has(w) && w.length > 1)
      .map((w) => w.replace(/(ing|ed|es|s)$/, '')),
  );
const overlap = (A, B, over) => [...A].filter((w) => B.has(w)).length / Math.max(1, over(A.size, B.size));
const digits = (t) => (String(t).match(/\d+/g) || []).join(',');
/** "within 30 days of delivery" and "within 14 days from delivery" are one rule. */
export const sameRule = (a, b) => /\d/.test(a + b) && overlap(ruleWords(a), ruleWords(b), Math.max) >= 0.75;
/** "within a set period from delivery" is a placeholder for "within 14 days from delivery". */
export const placeholderFor = (vague, exact) => {
  if (/\d/.test(vague) || !/\d/.test(exact)) return false;
  const all = ruleWords(vague);
  const V = new Set([...all].filter((w) => !VAGUE.has(w)));
  // it must say something vague ("a set period") and otherwise be the same rule
  return V.size < all.size && V.size >= 2 && overlap(V, ruleWords(exact), Math.min) >= 0.75;
};

const LIST_LABELS = {
  goals: 'Goal',
  rules: 'Business rule',
  compliance: 'Compliance',
  constraints: 'Constraint',
  assumptions: 'Assumption',
  successCriteria: 'Success measure',
};

function nextId(conflicts) {
  const n = conflicts.reduce((m, c) => Math.max(m, Number(String(c.id).replace(/\D/g, '')) || 0), 0) + 1;
  return `C-${String(n).padStart(3, '0')}`;
}

/** Make an empty record for a new spec. */
export function newRecord(id, now) {
  return { id, spec: null, stakeholders: [], history: [], issues: { anchor: null, epic: null, map: {} }, page: null, createdAt: now, updatedAt: now };
}

/**
 * Merge one stakeholder's interview into a record.
 * @param record   the stored record (newRecord() for a first interview)
 * @param incoming a parsed spec (parseSpec) as the agent sent it
 * @param who      { name, role }
 * @returns { record, summary: { added, refined, disagreements, settled } }
 */
export function mergeInterview(record, incoming, who, now = new Date().toISOString()) {
  const name = String(who?.name || 'Stakeholder').trim().slice(0, 80);
  const rec = JSON.parse(JSON.stringify(record));
  const summary = { added: 0, refined: 0, disagreements: [], settled: [] };
  const tag = (item) => ({ ...item, sources: item.sources?.length ? item.sources : [name] });

  // conflicts the agent settled or raised in this interview
  const prevConflicts = rec.spec?.conflicts || [];
  const conflicts = prevConflicts.map((c) => ({ ...c, positions: [...c.positions] }));
  for (const c of incoming.conflicts || []) {
    const hit = conflicts.find((x) => x.id === c.id || norm(x.topic) === norm(c.topic) || (c.ref && x.ref === c.ref && x.status === 'open'));
    if (hit) {
      if (c.status === 'resolved' && hit.status !== 'resolved') summary.settled.push(hit.id);
      if (c.status === 'resolved') hit.status = 'resolved'; // settled stays settled
      hit.resolution = c.resolution || hit.resolution;
      for (const p of c.positions) if (!hit.positions.some((q) => norm(q.stakeholder) === norm(p.stakeholder) && norm(q.says) === norm(p.says))) hit.positions.push(p);
    } else if (c.positions.length) {
      const added = { ...c, id: nextId(conflicts) };
      conflicts.push(added);
      if (added.status === 'open') summary.disagreements.push(added.id);
    }
  }
  const settledRefs = new Set(conflicts.filter((c) => c.status === 'resolved' && c.ref).map((c) => c.ref));
  const settling = summary.settled.length > 0;

  // Plain lists: add what is new. A sentence that only changes a number is the
  // same rule said differently: replaced when the owner is settling, otherwise a disagreement.
  const mergeList = (key, old = [], inc = []) => {
    const out = [...old];
    const stored = new Set(old.map(norm)); // the agent often echoes the stored list back
    for (const x of inc) {
      if (!x || stored.has(norm(x)) || out.some((y) => norm(y) === norm(x))) continue;
      const j = out.findIndex((y) => sameRule(y, x));
      if (settling) {
        // the owner's settled wording replaces every earlier version, including a vague placeholder
        const stale = out.map((y, i) => (sameRule(y, x) || placeholderFor(y, x) ? i : -1)).filter((i) => i >= 0);
        if (!stale.length) out.push(x);
        else {
          out[stale[0]] = x;
          for (const i of stale.slice(1).reverse()) out.splice(i, 1);
        }
        continue;
      }
      if (j < 0) {
        out.push(x);
        continue;
      }
      if (digits(out[j]) === digits(x)) continue; // reworded, same numbers: keep the first wording
      // the agent may already have recorded this one itself (same new number in an open disagreement)
      const fresh = (x.match(/\d+/g) || []).filter((d) => !(out[j].match(/\d+/g) || []).includes(d));
      const known = conflicts.some((c) => c.status === 'open' && c.positions.some((p) => fresh.some((d) => new RegExp(`\\b${d}\\b`).test(p.says))));
      if (known) continue;
      const [was, now] = gist(out[j], x);
      const c = {
        id: nextId(conflicts),
        topic: `${LIST_LABELS[key] || 'Rule'}: ${out[j]}`.slice(0, 200),
        ref: '',
        positions: [{ stakeholder: 'earlier interview', says: was }, { stakeholder: name, says: now }],
        status: 'open',
        resolution: '',
      };
      conflicts.push(c);
      summary.disagreements.push(c.id);
    }
    return out;
  };

  if (!rec.spec) {
    rec.spec = { ...incoming, conflicts };
    for (const list of Object.keys(LISTS)) rec.spec[list] = incoming[list].map(tag);
    summary.added = Object.keys(LISTS).reduce((n, l) => n + incoming[l].length, 0);
  } else {
    const spec = rec.spec;
    for (const [list, text] of Object.entries(LISTS)) {
      for (const inc of incoming[list]) {
        const i = spec[list].findIndex((x) => x.id === inc.id);
        if (i < 0) {
          spec[list].push(tag(inc));
          summary.added += 1;
          continue;
        }
        const cur = spec[list][i];
        const sources = union(cur.sources, inc.sources?.length ? inc.sources : [name]);
        if (norm(text(cur)) === norm(text(inc))) {
          spec[list][i] = { ...cur, sources: union(cur.sources, inc.sources), ...(list === 'userStories' ? { requirementIds: union(cur.requirementIds, inc.requirementIds) } : {}) };
          continue;
        }
        const own = !cur.sources?.length || cur.sources.some((s) => norm(s) === norm(name));
        if (own || settledRefs.has(cur.id)) {
          spec[list][i] = { ...inc, sources, ...(list === 'userStories' ? { requirementIds: union(cur.requirementIds, inc.requirementIds) } : {}) };
          summary.refined += 1;
          continue;
        }
        // someone else said it differently: keep theirs, record the disagreement
        const open = conflicts.find((c) => c.ref === cur.id && c.status === 'open');
        const mine = { stakeholder: name, says: text(inc).slice(0, 600) };
        if (open) {
          if (!open.positions.some((p) => norm(p.stakeholder) === norm(name))) open.positions.push(mine);
        } else {
          const c = {
            id: nextId(conflicts),
            topic: `${cur.id} ${label(list, cur)}`.slice(0, 200),
            ref: cur.id,
            positions: (() => {
              const [was, now] = gist(text(cur), text(inc));
              return [
                { stakeholder: (cur.sources || []).join(' and ') || 'earlier interview', says: was.slice(0, 600) },
                { ...mine, says: now.slice(0, 600) },
              ];
            })(),
            status: 'open',
            resolution: '',
          };
          conflicts.push(c);
          summary.disagreements.push(c.id);
        }
      }
    }
    const es = spec.executiveSummary;
    const ies = incoming.executiveSummary;
    es.overview = ies.overview || es.overview;
    es.goals = mergeList('goals', es.goals, ies.goals);
    for (const u of ies.targetUsers) {
      const hit = es.targetUsers.find((x) => norm(x.group) === norm(u.group));
      if (!hit) es.targetUsers.push(u);
      else if (!hit.description) hit.description = u.description;
    }
    for (const k of ['constraints', 'assumptions', 'successCriteria']) spec[k] = mergeList(k, spec[k], incoming[k]);
    spec.business.rules = mergeList('rules', spec.business.rules, incoming.business.rules);
    spec.business.compliance = mergeList('compliance', spec.business.compliance, incoming.business.compliance);
    for (const d of incoming.dependencies) if (!spec.dependencies.some((x) => norm(x.name) === norm(d.name))) spec.dependencies.push(d);
    if (incoming.openQuestions.length) spec.openQuestions = incoming.openQuestions;
    spec.metadata.clientName = spec.metadata.clientName || incoming.metadata.clientName;
    spec.conflicts = conflicts;
  }

  const s = rec.stakeholders.find((x) => norm(x.name) === norm(name));
  if (s) {
    s.role = who?.role || s.role;
    s.interviews += 1;
    s.lastAt = now;
  } else rec.stakeholders.push({ name, role: String(who?.role || '').slice(0, 80), interviews: 1, lastAt: now });
  rec.history = rec.history.concat({ at: now, stakeholder: name, added: summary.added, refined: summary.refined, disagreements: summary.disagreements.length }).slice(-50);
  rec.updatedAt = now;
  return { record: rec, summary };
}
