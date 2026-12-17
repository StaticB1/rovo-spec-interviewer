/**
 * Spec Interviewer: the readiness view, shown as a Jira issue panel and from
 * the Confluence byline. Built with Forge UI Kit; data comes from resolver.js.
 *
 * Developed by: Statotech Systems
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  SectionMessageAction,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  xcss,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

const AGENT = { type: 'forge', agentKey: 'spec-interviewer-agent', agentName: 'Spec Interviewer' };

const GATE = {
  ready: { appearance: 'success', ring: 'color.background.success', ink: 'color.text.success' },
  almost: { appearance: 'moved', ring: 'color.background.warning', ink: 'color.text.warning' },
  'not-ready': { appearance: 'removed', ring: 'color.background.danger', ink: 'color.text.danger' },
};
const SEVERITY = {
  blocker: { appearance: 'removed', label: 'Blocker' },
  warning: { appearance: 'moved', label: 'Fix' },
  tip: { appearance: 'default', label: 'Tip' },
};
const STATUS = { new: 'default', indeterminate: 'inprogress', done: 'success' };
const PARTS = [
  ['completeness', 'Complete', 40],
  ['clarity', 'Clear', 20],
  ['testability', 'Testable', 25],
  ['traceability', 'Traced', 15],
];

const card = xcss({
  padding: 'space.250',
  borderRadius: 'border.radius.300',
  backgroundColor: 'elevation.surface.sunken',
});
const badge = (bg) =>
  xcss({
    width: '112px',
    paddingBlock: 'space.200',
    borderRadius: 'border.radius.300',
    backgroundColor: bg,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  });
const track = xcss({ height: '6px', borderRadius: 'border.radius.full', backgroundColor: 'color.background.neutral', overflow: 'hidden' });
const fill = (pct, full) =>
  xcss({
    height: '6px',
    width: `${Math.max(2, Math.round(pct * 100))}%`,
    borderRadius: 'border.radius.full',
    backgroundColor: full ? 'color.background.success.bold' : 'color.background.brand.bold',
  });
const noShrink = xcss({ flexShrink: 0 });
const row = xcss({ paddingBlock: 'space.100', borderBottomWidth: 'border.width', borderBottomStyle: 'solid', borderBottomColor: 'color.border' });

const clip = (t, n = 44) => (String(t).length > n ? `${String(t).slice(0, n - 1).trimEnd()}…` : String(t));

function ask(prompt, setError) {
  rovo.open({ ...AGENT, prompt }).catch(() => setError('Rovo chat could not open here. Rovo has to be on for this site.'));
}

function Meter({ label, value, max }) {
  const pct = max ? value / max : 0;
  return (
    <Stack space="space.050">
      <Inline spread="space-between" alignBlock="center">
        <Text size="small" weight="medium">{label}</Text>
        <Text size="small" color="color.text.subtle">{`${value} / ${max}`}</Text>
      </Inline>
      <Box xcss={track}>
        <Box xcss={fill(pct, value === max)} />
      </Box>
    </Stack>
  );
}

function ScoreCard({ v }) {
  const r = v.readiness;
  const g = GATE[r.gate] || GATE['not-ready'];
  return (
    <Box xcss={card}>
      <Inline space="space.300" alignBlock="center">
        <Box xcss={badge(g.ring)}>
          <Stack space="space.0" alignInline="center">
            <Heading size="xlarge" as="div">{String(r.score)}</Heading>
            <Text size="small" color="color.text.subtle">of 100</Text>
          </Stack>
        </Box>
        <Stack space="space.150" grow="fill">
          <Text size="small" color="color.text.subtle">
            {`${r.counts.functional} requirements · ${r.counts.stories} stories · ${r.counts.covered} of ${r.counts.functional} traced to a story`}
          </Text>
          {PARTS.map(([k, label, max]) => (
            <Meter key={k} label={label} value={r.parts[k]} max={max} />
          ))}
        </Stack>
      </Inline>
    </Box>
  );
}

function Readiness({ v }) {
  const r = v.readiness;
  return (
    <Stack space="space.200">
      <ScoreCard v={v} />
      <Stack space="space.100">
        <Heading size="xsmall">Sections</Heading>
        <TagGroup>
          {r.sections.map((s) => (
            <Tag key={s.key} text={`${s.done ? '✓' : '○'} ${s.label}`} color={s.done ? 'greenLight' : 'standard'} />
          ))}
        </TagGroup>
      </Stack>
      {r.flags.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">What to fix first</Heading>
          <Stack space="space.0">
            {r.flags.map((f, i) => (
              <Box key={i} xcss={row}>
                <Inline space="space.150" alignBlock="start">
                  <Box xcss={noShrink}>
                    <Lozenge appearance={(SEVERITY[f.severity] || SEVERITY.tip).appearance}>{(SEVERITY[f.severity] || SEVERITY.tip).label}</Lozenge>
                  </Box>
                  <Stack space="space.025">
                    <Text>
                      <Strong>{f.ref}</Strong> {f.message}
                    </Text>
                    {f.quote ? <Text size="small" color="color.text.subtle">{`“${f.quote}”`}</Text> : null}
                  </Stack>
                </Inline>
              </Box>
            ))}
          </Stack>
        </Stack>
      ) : (
        <SectionMessage appearance="success" title="Nothing left to fix">
          <Text>Every section is filled, every story has acceptance criteria and every quality target has a number.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

function Disagreements({ v, setError }) {
  const open = v.conflicts.filter((c) => c.status === 'open');
  const settled = v.conflicts.filter((c) => c.status !== 'open');
  if (!v.conflicts.length) {
    return (
      <SectionMessage appearance="success" title="No disagreements">
        <Text>Everyone interviewed so far agrees. Interview another stakeholder to test that.</Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.150">
      {open.map((c) => (
        <SectionMessage
          key={c.id}
          appearance="warning"
          title={`${c.id} · ${clip(c.topic)}`}
          actions={[
            <SectionMessageAction key="s" onClick={() => ask(`Help me settle disagreement ${c.id} (${c.topic}) in the spec for ${v.projectName}.`, setError)}>
              Settle with the agent
            </SectionMessageAction>,
          ]}
        >
          <Stack space="space.050">
            {c.positions.map((p, i) => (
              <Text key={i}>
                <Strong>{p.stakeholder}</Strong>
                {p.role ? ` (${p.role})` : ''}: “{p.says}”
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      ))}
      {settled.map((c) => (
        <SectionMessage key={c.id} appearance="success" title={`${c.id} settled · ${clip(c.topic, 34)}`}>
          <Text>{c.resolution || 'Settled.'}</Text>
        </SectionMessage>
      ))}
    </Stack>
  );
}

function Stakeholders({ v, setError }) {
  return (
    <Stack space="space.150">
      <DynamicTable
        head={{ cells: [{ key: 'n', content: 'Stakeholder' }, { key: 'r', content: 'Role' }, { key: 'i', content: 'Interviews' }] }}
        rows={v.stakeholders.map((s, i) => ({
          key: `s${i}`,
          cells: [
            { key: 'n', content: <Strong>{s.name}</Strong> },
            { key: 'r', content: s.role || '—' },
            { key: 'i', content: String(s.interviews) },
          ],
        }))}
      />
    </Stack>
  );
}

function Traceability({ v }) {
  const covered = v.trace.filter((t) => t.live.length).length;
  return (
    <Stack space="space.150">
      <Text>{`${covered} of ${v.trace.length} requirements have a Jira story.`}</Text>
      <DynamicTable
        head={{ cells: [{ key: 'r', content: 'Requirement' }, { key: 's', content: 'Stories' }, { key: 'j', content: 'Jira' }] }}
        rows={v.trace.map((t) => ({
          key: t.id,
          cells: [
            { key: 'r', content: <Text><Strong>{t.id}</Strong> {t.title}</Text> },
            { key: 's', content: t.storyIds.join(', ') || '—' },
            {
              key: 'j',
              content: t.live.length ? (
                <Inline space="space.075" shouldWrap>
                  {t.live.map((x) => (
                    <Inline key={x.key} space="space.050" alignBlock="center">
                      <Link href={`${v.base}/browse/${x.key}`} openNewTab>{x.key}</Link>
                      <Lozenge appearance={STATUS[x.category] || 'default'}>{x.name || 'to do'}</Lozenge>
                    </Inline>
                  ))}
                </Inline>
              ) : (
                <Lozenge appearance="removed">no story</Lozenge>
              ),
            },
          ],
        }))}
      />
    </Stack>
  );
}

function Compact({ v, setError }) {
  const r = v.readiness;
  const g = GATE[r.gate] || GATE['not-ready'];
  const open = v.conflicts.filter((c) => c.status === 'open');
  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Text weight="bold">{v.projectName}</Text>
        <Lozenge appearance={g.appearance} isBold>{r.gateLabel}</Lozenge>
      </Inline>
      {v.thisIssue?.ref && v.thisIssue.ref !== 'epic' ? (
        <SectionMessage appearance="information" title={`From the spec: ${v.thisIssue.ref}`}>
          {v.thisIssue.requirements.length ? <Text>{`Covers ${v.thisIssue.requirements.join('; ')}`}</Text> : <Text>{v.thisIssue.story}</Text>}
        </SectionMessage>
      ) : null}
      <Inline space="space.100" alignBlock="baseline">
        <Heading size="xlarge" as="div">{String(r.score)}</Heading>
        <Text color="color.text.subtle">{`of 100 · ${v.stakeholders.length} interviewed`}</Text>
      </Inline>
      {PARTS.map(([k, label, max]) => (
        <Meter key={k} label={label} value={r.parts[k]} max={max} />
      ))}
      {open.length ? (
        <SectionMessage appearance="warning" title={`${open.length} disagreement${open.length > 1 ? 's' : ''} to settle`}>
          <Text>{open.map((c) => c.topic).join('; ')}</Text>
        </SectionMessage>
      ) : null}
      <Button appearance="primary" shouldFitContainer onClick={() => ask(`Interview a stakeholder for ${v.projectName}. Load the shared spec, then ask me my name and role.`, setError)}>
        Interview a stakeholder
      </Button>
    </Stack>
  );
}

function App() {
  const [v, setV] = useState(null);
  const [error, setError] = useState('');
  const sig = (x) => (x ? JSON.stringify([x.found, x.updatedAt, x.readiness?.score, x.conflicts?.map((c) => c.status), x.trace?.map((t) => t.live.map((l) => l.name))]) : '');
  const load = (quiet) => {
    if (!quiet) setV(null);
    invoke('getView')
      .then((nv) => setV((old) => (quiet && sig(old) === sig(nv) ? old : nv)))
      .catch((e) => (quiet ? null : setError(e.message || 'Could not load the spec.')));
  };
  // load once, then check quietly every 8 seconds for 20 minutes, so a save in the chat shows up here
  useEffect(() => {
    load(false);
    let n = 0;
    const timer = setInterval(() => (++n > 150 ? clearInterval(timer) : load(true)), 8000);
    return () => clearInterval(timer);
  }, []);

  if (!v && !error) return <Spinner label="Loading the spec" />;
  if (!v) return <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage>;

  if (!v.found && v.moduleKey === 'spec-context') {
    return (
      <Stack space="space.150">
        <Text>No spec yet. Interview the people involved before writing stories.</Text>
        <Button appearance="primary" shouldFitContainer onClick={() => ask(`Start a requirements interview for ${v.issueKey}${v.summary ? `: ${v.summary}` : ''}. Read the issue first.`, setError)}>
          Start the interview
        </Button>
      </Stack>
    );
  }
  if (!v.found) {
    const prompt = v.issueKey
      ? `Start a requirements interview for ${v.issueKey}${v.summary ? `: ${v.summary}` : ''}. Read the issue first.`
      : 'Start a requirements interview from this page. Read the page first.';
    return (
      <EmptyState
        header="No spec for this work yet"
        description="Spec Interviewer talks to each person involved, one question at a time, spots where they disagree, and scores the spec before a single story is made."
        primaryAction={<Button appearance="primary" onClick={() => ask(prompt, setError)}>Start the interview</Button>}
      />
    );
  }

  if (v.moduleKey === 'spec-context') return <Compact v={v} setError={setError} />;
  const open = v.conflicts.filter((c) => c.status === 'open').length;
  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Stack space="space.025">
          <Heading size="medium">{v.projectName}</Heading>
          <Text size="small" color="color.text.subtle">
            {`${v.stakeholders.length} ${v.stakeholders.length === 1 ? 'person' : 'people'} interviewed${open ? ` · ${open} disagreement${open > 1 ? 's' : ''} to settle` : ''}`}
          </Text>
        </Stack>
        <Lozenge appearance={(GATE[v.readiness.gate] || GATE['not-ready']).appearance} isBold>
          {v.readiness.gateLabel}
        </Lozenge>
      </Inline>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {v.thisIssue?.ref && v.thisIssue.ref !== 'epic' ? (
        <SectionMessage appearance="information" title={`From the spec: ${v.thisIssue.ref}`}>
          <Text>{v.thisIssue.story}</Text>
          {v.thisIssue.requirements.length ? <Text size="small">{`Covers ${v.thisIssue.requirements.join('; ')}`}</Text> : null}
        </SectionMessage>
      ) : null}
      <Tabs id="spec-tabs">
        <TabList>
          <Tab>Readiness</Tab>
          <Tab>{open ? `Disagreements (${open})` : 'Disagreements'}</Tab>
          <Tab>{`Stakeholders (${v.stakeholders.length})`}</Tab>
          <Tab>Traceability</Tab>
        </TabList>
        <TabPanel><Box paddingBlock="space.200"><Readiness v={v} /></Box></TabPanel>
        <TabPanel><Box paddingBlock="space.200"><Disagreements v={v} setError={setError} /></Box></TabPanel>
        <TabPanel><Box paddingBlock="space.200"><Stakeholders v={v} setError={setError} /></Box></TabPanel>
        <TabPanel><Box paddingBlock="space.200"><Traceability v={v} /></Box></TabPanel>
      </Tabs>
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={() => ask(`Interview a stakeholder for ${v.projectName}. Load the shared spec, then ask me my name and role.`, setError)}>
          Interview a stakeholder
        </Button>
        {v.page?.url ? <LinkButton href={v.page.url} target="_blank">Open spec page</LinkButton> : null}
        <Button appearance="subtle" onClick={() => load(false)}>Refresh</Button>
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
