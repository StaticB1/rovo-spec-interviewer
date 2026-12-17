# Spec Interviewer for Rovo

An Atlassian Forge app for Codegeist 2026. Real requirements come from several people who want different things. Spec Interviewer is a **Rovo agent** that interviews each stakeholder in turn, inside Jira or Confluence, and merges their answers into **one shared spec**. It records who said what and flags where people disagree. It also scores how ready the spec is to build. Only when the owner has settled the disagreements does it write the spec to a **Confluence page** and turn it into a **Jira epic and stories**. Existing issues are linked rather than duplicated, and every requirement is traced to its story.

Made by Statotech Systems.

## What you see

- **The agent** in Rovo chat. It loads the shared spec, asks who it is talking to, and interviews them one question at a time about the gaps. It tells them when they contradict someone interviewed earlier.
- **A Jira issue panel and a sidebar section** with a readiness score out of 100 and its four parts: complete, clear, testable, traced. They also list missing sections, vague wording quoted from the spec, open disagreements side by side, everyone interviewed, and a traceability table with live Jira status. "Interview a stakeholder" opens the agent with the right prompt.
- **A Confluence byline** on the spec page ("Spec 96 · ready to build") that opens the same view.
- **The spec page.** It lists who was interviewed, the readiness score, any open disagreements, a "Said by" column for each requirement, the settled disagreements, and a traceability table that uses Jira's own issue macro.

## How it works

```
 Stakeholder A ─┐                         ┌─> readiness (code, 0-100) ──> Jira panel, sidebar, Confluence byline
 Stakeholder B ─┼─ Rovo agent ─ save-interview ─ merge ─┤
 Owner ─────────┘   (prompts/interviewer.md)   (who said what,   └─> disagreements ──> gate on create-stories
                                                number changes = conflict)
                         publish-spec ──> Confluence page (stakeholders, score, traceability)
                         create-stories ─> Jira epic + stories (duplicates linked, page refreshed)
```

| Piece | File |
| --- | --- |
| Manifest: the agent, 7 actions, the Jira panel and sidebar, the Confluence byline, scopes | `manifest.yml` |
| The agent's instructions (multi-stakeholder interview, disagreements, readiness, publishing) | `prompts/interviewer.md` |
| Action handlers (Jira and Confluence REST) | `src/index.js` |
| Merging one interview into the shared spec, with attribution and conflict detection | `src/merge.js` |
| Readiness score, gate, flags and traceability, all computed by code | `src/readiness.js` |
| Storage: Forge KVS, mirrored to the spec page and Jira issues so both products share one spec | `src/store.js` |
| Spec cleaning, Confluence storage format, Jira ADF and issue payloads | `src/spec.js` |
| UI Kit screens (issue panel, sidebar, byline) and their resolver | `src/frontend/index.jsx`, `src/resolver.js` |
| Tests (node:test) | `test/` |

### Actions

- `find-workspace`: the Confluence spaces and Jira projects the user can use, and where the chat was opened.
- `read-context`: reads a Jira issue or Confluence page to start from.
- `load-spec`: the shared spec so far, who was interviewed, open disagreements and readiness. Called at the start of every interview.
- `save-interview` (asks the user to confirm): merges one stakeholder's answers. New items are tagged with the speaker. A person may refine what they said. A change to what someone else said, or a rule whose number changes ("30 days" against "14 days"), becomes a disagreement instead of an overwrite, even when the wording changes too ("within 30 days of delivery" against "within 14 days from delivery"). Nothing is deleted, with one exception: when the owner settles a disagreement, the agreed rule replaces the earlier versions of it, including a vague placeholder such as "within a set period".
- `review-readiness`: the score, the gate and the fix list.
- `publish-spec` (confirm): writes or updates the spec page.
- `create-stories` (confirm): refuses while disagreements are open, unless the owner overrides. It skips stories already made, and searches the project for look-alike issues and links them instead of creating duplicates. It then refreshes the page's traceability table.

### The readiness score

Worked out by code, never by the model: completeness 40 (ten sections), clarity 20 (vague words such as "fast" or "user-friendly" with no number), testability 25 (stories with two or more acceptance criteria, quality targets with a number) and traceability 15 (requirements delivered by a story). The gate is **ready to build** at 80 or more with no open disagreements and at least two people interviewed.

### Data

Every REST call that reads or changes your content runs as the signed-in user (`asUser`), so the agent can only see and change what that person already can. The shared spec is kept in the app's Forge storage on your site. Because Jira and Confluence are separate installations, a compressed copy is also saved as an app property on the spec page and on the Jira issue and epic. No data leaves Atlassian, and no API keys are needed.

## For judges: how to test it

1. Open the install link on the Devpost entry and install the app on your Atlassian site, for Jira and for Confluence. Rovo must be on for the site (Settings, Rovo).
2. Open any Jira issue that describes a feature. Click the apps button next to the issue title and add **Spec Interviewer**, then press **Start the interview**. Rovo opens with the agent.
3. Answer as the first stakeholder, giving your name and role, and confirm the save when asked. The panel shows the score and says it needs a second voice.
4. Click **Interview a stakeholder** and answer as someone else who contradicts something (for example a different deadline or limit). The agent and the panel show the disagreement, and asking for stories is refused.
5. Say as the owner which way to go. The gate turns green. Ask it to publish the spec and create the stories, then open the page and look at the byline, the traceability table and the stories.

## Install it yourself

You need Node.js 22, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and an Atlassian developer site with Rovo.

```sh
npm ci
npm test                      # unit tests (node:test)
cp .env.example .env          # fill in your Atlassian email and API token, then export them
forge login
forge register "Spec Interviewer"   # replaces the placeholder app id in manifest.yml
forge lint
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge install -e development --site <your-site>.atlassian.net --product confluence
```

## Licence

MIT. See `LICENSE`.
