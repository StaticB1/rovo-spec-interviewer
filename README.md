# Spec Interviewer for Rovo

An Atlassian Forge app for Codegeist 2026. It adds a **Rovo agent** that interviews a stakeholder inside Jira or Confluence about what they want built, keeps a structured requirements spec as the conversation goes, and, once the stakeholder says yes, writes the spec to a **Confluence page** and turns it into a **Jira epic and stories** with acceptance criteria.

Made by Statotech Systems.

## How it works

```
Stakeholder ── chats with ──> Rovo agent (prompts/interviewer.md)
                                  │
          ┌───────────────┬───────┴────────┬────────────────┐
   find-workspace    read-context     publish-spec     create-stories
   spaces/projects   issue or page    Confluence page  Jira epic + stories
```

| Piece | File |
| --- | --- |
| Manifest: the agent, 4 actions, functions, scopes | `manifest.yml` |
| The agent's instructions (interview, advice, finishing, spec shape) | `prompts/interviewer.md` |
| Action handlers (Jira and Confluence REST) | `src/index.js` |
| Spec cleaning, Confluence storage format, Jira ADF and issue payloads | `src/spec.js` |
| Tests for `spec.js` | `test/spec.test.js` |

### Actions

- `find-workspace`: the Confluence spaces and Jira projects the user can use, and where the chat was opened.
- `read-context`: reads a Jira issue or Confluence page (the current one by default) to start from.
- `publish-spec`: creates the spec page in a space, or updates it in place if the project already has one.
- `create-stories`: an epic plus one story per user story (per functional requirement if there are none), labelled `spec-interviewer`, each linked to the spec page.

Every REST call runs as the signed-in user (`asUser`), so the agent can only read and write what that person already can. The app stores no data of its own and needs no API keys.

## For judges: how to test it

1. Open the install link on the Devpost entry and install the app on your Atlassian site, for Jira and for Confluence. Rovo must be on for the site (Settings, Rovo).
2. Open Rovo chat in Jira or Confluence and pick the **Spec Interviewer** agent.
3. Choose "Interview me about a new feature" and answer its questions (a few minutes is enough).
4. When it shows the summary, say yes. It publishes the spec page to the Confluence space you name and creates the epic and stories in the Jira project you name, and replies with the links.

You can also open a Jira issue or Confluence page first and choose "Turn this Jira issue into a full spec".

## Install it yourself

You need Node.js 22, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and an Atlassian developer site.

```sh
npm ci
npm test                      # unit tests for the spec code (node:test)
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
