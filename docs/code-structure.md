# Code Structure

How the Meritage Desktop repository is laid out, how a click in the window reaches the database or
a Blue Book script and back, and where to look when you need to change something. Read this
first. [devguide-research-agent.md](devguide-research-agent.md) goes deep on the research agent.

The rules this follows are in [project-standards.md](project-standards.md), copied from the CRM.
That page is written for Laravel + SPA projects. Section 8 lists how this app maps onto it and
where it differs.

---

## 1. The repository

```
MeritageDesktop/
├── src/main/        Electron main process (Node.js): window, IPC routes, services
├── src/preload.js   The bridge: the only API the page can call
├── src/renderer/    The page (HTML, CSS, ES modules): Run jobs, Companies, Settings
├── bluebook/        The Blue Book scripts (TypeScript), copied from the standalone ../bluebook
├── scripts/         Build, test and terminal helpers (build-bluebook.mjs, test.mjs, agent.mjs)
├── docs/            This page, project-standards.md, feature guides
├── out/bluebook/    Compiled Blue Book scripts (build output, not committed)
└── dist/            Installers (build output, not committed)
```

The main process and the page are one app, but they run in separate processes and talk only
through IPC (`ipcRenderer.invoke` → `ipcMain.handle`). The page has no Node.js access
(`contextIsolation`, `sandbox`, no `nodeIntegration`).

```bash
npm install
npm start          # compiles bluebook/ to out/bluebook/, then opens the app
npm test           # unit tests (Vitest)
npm run typecheck  # tsc over bluebook/
npm run dist:win   # Windows installer in dist/ (dist:mac on a Mac)
```

A PostgreSQL server must be running. Settings → Required tools installs one.

---

## 2. End-to-end flow

One click, from the window to a running script and back. Clicking **Run agent** on Run jobs is a
typical example:

```
 src/renderer                                         src/main
 ────────────                                         ────────
 features/run-jobs/runJobs.js   (form submit)
        │ startJob("agent", { limit: "5" })
        ▼
 features/run-jobs/jobs.js      api.startJob(...)
        ▼
 api.js → window.api (preload.js) ──IPC "job:start"──►  ipc.js  (one route per channel)
                                                              │
                                                              ▼
                                                  services/jobs.service.js  startJob()
                                                    lib/jobs.js buildJob() → script + args
                                                    lib/settings.js scriptEnv() → env
                                                              │ spawn (Electron's Node.js)
                                                              ▼
                                                  out/bluebook/bluebook-agent.mjs
                                                    Claude Code / Claude API / Qwen → PostgreSQL
                                                              │ stdout / stderr
        ┌──────────── "job:output" events ◄──────────────────┘
        ▼                                         "job:exit" when it ends
 features/run-jobs/log.js  output()
 main.js onExit → refresh counts (loadStats), re-check tools
```

Reads work the same way, minus the child process. For example, the Companies page calls
`api.companies(q)`, which goes over IPC `db:companies` to `companies.service.js`, then to
`lib/companies.js` (the query), then to PostgreSQL. The rows come back as the promise's result.

---

## 3. Main process: `src/main/`

### 3.1 Request flow

```
preload.js ──IPC──► ipc.js ─► services/*.service.js ─► lib/*.js (pure rules)
 (fixed API)       (routes)      │
                                 ├─► pg Pool → PostgreSQL           (companies.service)
                                 ├─► child process: Blue Book script (jobs.service)
                                 └─► winget / Homebrew / Ollama API  (services/tools/)
```

- **`ipc.js`** is the route table: one entry per channel, and each calls **one** service
  method. No logic lives there. Errors thrown in a service reach the page as a rejected promise
  with the message.
- **Services** hold the work and the side effects: file system, child processes, the database,
  `fetch`. A service that only reads settings takes them from `settings.service.js`.
- **`lib/`** holds pure functions: no Electron, no file system, no network. These are what the
  tests cover. When a service grows a rule (a validation, a mapping, a query), put the rule in
  `lib/` and call it.
- **One process at a time.** `jobs.service.js` runs either a job or a tool install, never two
  at once (`runProcess`). Install services call `runProcess` so their output streams to the
  same log.

### 3.2 Folders

| Path | What lives there |
| --- | --- |
| `index.js` | App lifecycle: creates the window, registers IPC, stops the running job and closes the pool on quit |
| `config.js` | Fixed values and paths: default database URL, Ollama host, Qwen model, PostgreSQL version, `SCRIPTS_DIR` |
| `ipc.js` | Every IPC channel (`settings:*`, `meta:get`, `job:*`, `db:*`, `tools:*`, `crm:*`, `research:*`, `email:*`, `autorun:*`, `heartbeat:refresh`, `shell:open`). Locked until CRM sign-in: only the `PUBLIC` channels (`crm:status`, `crm:verify`, `crm:login`, `crm:logout`, `shell:open`) answer before it |
| `services/settings.service.js` | Loads and saves `settings.json` in the app's userData folder; keys encrypted with `safeStorage`. `onSave` listeners (the database pool reconnects) |
| `services/jobs.service.js` | `runProcess` (one at a time, streams output, keeps the script's `BLUEBOOK_RESULT` line as `result`), `startJob`, `stopJob`, `loadMeta` (trade/region lists from the search script), `nodeCommand` (which Node.js and env run the scripts) |
| `services/companies.service.js` | The `pg` pool; Run jobs counts (`stats`), the Companies list, CSV export |
| `services/crm.service.js` | The Orchard CRM connection: sign in / out, the encrypted token (`crm-session.json`), downloading every contact and syncing changes, saving contact edits, deal history, saving research changes to a chosen environment (`pushChanges`) |
| `services/autorun.service.js` | The automatic run: opening at login (Windows login item, Mac LaunchAgent), the weekday schedule timer, running the chosen services one after another, and the Orchard check-in at the end (3.4.4) |
| `services/heartbeat.service.js` | Orchard's heartbeats (`GET /desktop/heartbeats`): polled at startup and hourly while signed in, one notification per missed job per day; keeps `heartbeat.json` (last scheduled run date, notified days) |
| `services/contactResearch.service.js` | The Contacts research agent: picks contacts, runs the chosen agent (Qwen or Claude Code) per contact, keeps the suggestions for review (3.4.2) |
| `services/tools/` | Required tools: `system.service.js` (winget, Homebrew), `postgres.service.js`, `ollama.service.js`, `node.service.js`, `claude-code.service.js`, and `tools.service.js` which gathers them for Settings |
| `lib/settings.js` | Defaults, `applyInput` (what a Settings save may change), `publicView` (what the page may see: never the keys), `scriptEnv` (the scripts' environment) |
| `lib/jobs.js` | `buildJob`: the allowed jobs and their command-line arguments |
| `lib/companies.js` | The list query, paging, CSV, friendly database errors |
| `lib/crm.js` | The CRM environments (`crmEnvironments`, `defaultCrmEnvironment`) and address (`apiBase`), its error messages, which fields an edit changed, contact search and sync merging |
| `services/email.service.js` | The Email page: checks Claude's Gmail connector, runs the read-only inbox scan through Claude Code page by page, results in memory, CSV export (3.4.3) |
| `services/tools/claudeCode.runner.js` | Runs `claude -p` headless on the user's plan (finds the command, strips API keys, prompt on stdin, JSON answer); shared by the research agent and the Email page |
| `services/tools/qwen.runner.js` | One question for the local Qwen model with web search and a JSON answer (`askQwen` from the Blue Book agent, with the Qwen settings); used by the Contacts research agent |
| `lib/emailScan.js` | Email rules: search phrases, the connector state from `claude mcp list`, the per-page prompt and answer schema, checking answers, Gmail links, firm from domain, CSV |
| `lib/autorun.js` | Automatic run rules: its settings (`cleanAutorun`, `cleanSchedule`), the steps and why one is skipped (`autorunSteps`), the schedule (`isDue`, `nextRunAt`), the check-in body and status (`checkinPayload`, `checkinStatus`), the login launch arguments, the LaunchAgent plist, the notification text |
| `lib/bluebookResult.js` | Reading the Blue Book scripts' last stdout line, `BLUEBOOK_RESULT {json}`, and summing its metrics across steps |
| `lib/heartbeat.js` | Orchard heartbeat rules: checking the response, which missed jobs still need a notification today |
| `lib/contactResearch.js` | Research agent rules: candidates, type from deal history, prompt and answer schema, checking answers, matching a contact across CRMs, what an approval may change |
| `lib/tools.js` | PostgreSQL password rule, local connection string, Ollama model matching |

### 3.3 Data

The Blue Book scripts own the schema. `bluebook-search.mjs --setup` (the **Set up database** button)
creates it, and the agent adds its own columns when it runs. The app only reads.

| Table | Notes |
| --- | --- |
| `companies` | One row per Blue Book company, keyed by `proview_id`. `website`, `emails` (comma-separated), `details_checked_at`, `emails_checked_at`; the agent adds `agent_checked_at`, `agent_confidence`, `agent_notes`, `agent_sources` |
| `company_listings` | Which trade × region searches found the company |
| `company_trades` | The trades on the company's profile |

The pipeline fills `companies` step by step, and each step only touches rows the previous one
finished. The Run jobs counts in `stats()` mirror those conditions. **If you change a step's
`WHERE` clause in a script, change `stats()` too.**

| Step | Job | Script | Picks companies where |
| --- | --- | --- | --- |
| 1 | `search` | `bluebook-search --location --trades` | (adds new companies) |
| 2 | `details` | `bluebook-search --fill-details` | `details_checked_at IS NULL` |
| 3 | `emails` | `bluebook-search --emails` | has a website, `emails_checked_at IS NULL` |
| 4 | `agent` | `bluebook-agent` | details checked, and no website or no email found; `agent_checked_at IS NULL` |

### 3.4 Settings and secrets

- `settings.json` is in Electron's userData folder: `%APPDATA%\Meritage Desktop` when installed,
  `%APPDATA%\meritage-desktop` under `npm start`, and `~/Library/Application Support/…` on a Mac.
- The Anthropic and Ollama keys are saved as `apiKeyEnc` / `ollamaApiKeyEnc`, encrypted with the
  OS keychain (`safeStorage`). They go to the scripts as environment variables
  (`ANTHROPIC_API_KEY`, `OLLAMA_API_KEY`) and are **never sent to the page**
  (`publicView` blanks them and sends `hasApiKey`-style flags instead).
- Saved keys take priority over the user's own environment. An empty field keeps the saved key.
- `scripts/agent.mjs` (the terminal commands) reads the same file for the plain settings, but it
  can't decrypt the keys.
- The Orchard CRM sign-in is kept apart, in `crm-session.json` next to `settings.json`: the CRM
  address, the user's name and permissions, and the token encrypted with `safeStorage`
  (`tokenEnc`). The token stays in `crm.service.js`; the page only gets `crm:status`.

### 3.4.1 Orchard CRM sign-in and contacts

**Sign-in comes first.** The app opens on a CRM sign-in screen (`features/auth/auth.js`); Run
jobs, Companies, Settings and Contacts appear only after signing in with a CRM account. This is
enforced in the main process too: `ipc.js` refuses every other channel with "Sign in to the CRM
first." while `crm.isSignedIn()` is false, so hiding the UI is not the only guard.

- At startup `crm:verify` calls `GET /desktop/auth/me` with the saved token. A 401 (revoked or
  expired) signs out and shows the sign-in screen; an unreachable CRM keeps the saved sign-in so
  the Blue Book side still works offline.
- The sidebar shows the user, the environment and **Sign out**. Signing out revokes the token on
  the CRM and returns to the sign-in screen; a job already running keeps running.
- If the CRM ends the sign-in while the app is open (a 401 on Contacts), the app goes back to the
  sign-in screen with a message.

**Environments.** The sign-in form picks one of three CRMs (`CRM_ENVIRONMENTS` in `config.js`):

| Environment | Default API address | Override with |
| --- | --- | --- |
| Live | `https://api.orchard-crm.com` | `CRM_LIVE_URL` |
| Staging | `https://staging.api.orchard-crm.com` (`staging.orchard-crm.com` is the web app, not the API) | `CRM_STAGING_URL` |
| Development | `http://localhost:8000` (`php artisan serve` in `crm_api`) | `CRM_DEVELOPMENT_URL` |

- The app adds `/api/v1`. Plain `http` is refused for anything but this computer.
- `CRM_ENV` (`live`, `staging` or `development`) sets which environment the form starts on.
  Unset, it starts on Development under `npm start` and on Live in the installed app.
- While developing, `src/main/index.js` and `scripts/agent.mjs` read these from `.env`
  (copy `.env.example`); variables already set in the shell win. The installed app never reads
  `.env`.
- The session remembers which address it signed in to, and the page shows the environment's name
  next to the user's.

The Contacts page talks to the CRM's desktop API (`crm_api`, `/api/v1/desktop/*`):

| Call | What it does |
| --- | --- |
| `POST /desktop/auth/login` | Email + password (+ `device_name`) → a Sanctum token that works only on `/desktop/*` and expires after 30 days (`DESKTOP_TOKEN_TTL_DAYS`) |
| `GET /desktop/auth/me`, `POST /desktop/auth/logout` | Who is signed in; revoke this token |
| `GET /desktop/contacts` | Pages of full contacts (`per_page` up to 1000). `updated_since` returns only changes, archived ones with `archived_at` set |
| `GET` / `PATCH /desktop/contacts/{id}` | One contact; change only the fields sent (tags: the full list) |
| `POST /desktop/contacts` | Add a contact (the web "Add Contact" form's rules; needs Contacts "create"). 201 with it; 409 with the existing contact when the email is already on file, which is left unchanged. Used by PE outreach's Add to CRM |
| `GET /desktop/contacts/edited` | Contacts a person already edited (web app or a desktop save), from `activity_logs`: the latest edit and who made it. Not counted: system writes, bulk runs (over 200 edits by one user in an hour, e.g. a GHL re-sync), updates that only set `is_added_to_company`. The research agent skips these |
| `GET /desktop/billing/overview` | The Stripe overview the web Billing / Fees page shows (`period=30d\|90d\|12m\|ytd\|all`, `fresh=1` skips the CRM's 2-minute cache): paid and overdue invoices tagged with their deal, totals, MRR, payments recorded in the CRM. Read-only. Needs the "Billing" account feature (User Management → Edit Profile), checked on the server; 403 otherwise. Used by the Accounting page |
| `GET /desktop/contacts/{id}/deal-history` | The contact's part in deals: deal contact, opportunity contact, referrer, buyer target lists (at most 25 each). Read by the research agent. A CRM without it answers 404 and the agent goes on without history |

Contacts are held in memory only and downloaded again each run: no copy of the CRM is written to
disk. Reading needs the Contacts "view" permission in the CRM, editing needs "edit". A 401 (token
expired or revoked) signs the app out.

### 3.4.2 Contacts research agent

**Research agent** (next to Sync on the Contacts page) works on the contacts in the current list
(the page's search and type filter), in list order, up to the number chosen (at most 200).
`services/contactResearch.service.js` runs it; the rules are in `lib/contactResearch.js`.

1. **Which contacts.** Contacts without a name or without a company are skipped: the search is
   by name and company. So are contacts a person already edited in the CRM
   (`/desktop/contacts/edited`), unless that box is unticked; a CRM without that list skips none
   and the dialog says so. "Find missing email and phone" takes contacts whose email is not a valid
   address or whose phone has fewer than 7 digits ("N/A" counts as none). "Check the contact
   type" takes every remaining contact.
2. **Deal history first.** For each contact the agent reads `deal-history`. When it points one way
   only (deal or opportunity contact → Seller, target buyer → Buyer, referred an opportunity →
   Referrer) that is the suggested type and no web search is spent on it.
3. **Claude Code.** Otherwise, and for any missing email or phone, it runs the `claude` command
   (found like the Blue Book agent's, on the user's Claude plan, never an API key) with only
   `WebSearch` and `WebFetch`, no MCP servers or settings, and a JSON schema for the answer
   (`RESULT_SCHEMA`). The prompt carries the contact, its notes (overview, call notes, notes) and
   the deal history. Two contacts run at once; each has 5 minutes. Claude Code not signed in or
   out of plan usage stops the run.

   **Qwen instead.** When Settings' research agent is Qwen, the same prompt, `SYSTEM` and
   `RESULT_SCHEMA` go to the local Qwen model through `tools/qwen.runner.js`, which reuses the Blue
   Book agent's Qwen loop (`askQwen`, with web_search and web_fetch, and the Qwen settings: model,
   Ollama address, Ollama search or free search). One contact runs at a time; Ollama down, the model
   missing, or search refused stops the run. Any other choice (Claude Code or the Claude API) uses
   Claude Code here. The PE outreach scan always uses Claude Code: only Claude's Gmail connector can
   read the inbox.
4. **Review.** Only valid values that differ from the CRM's are shown (`suggestionsFrom`), with the
   reason and source. Nothing is approved until the user ticks it; values can be corrected first.
5. **Save.** The approved fields (only `email`, `phone`, `contact_type`: `cleanApproval`) go to the
   environment chosen in the dialog through `crm.pushChanges`:
   - The environment signed in to: matched by id, `PATCH`ed, the downloaded copy updated.
   - Another environment: the user's sign-in there is used for this save only (the token is
     revoked afterwards and never saved, and a 401 there does not sign the app out). Ids differ
     between CRMs, so each contact is matched by email, or by name and company
     (`sameContact`); no match or several matches skip it.
   - **Live** asks for confirmation in the page, and the main process refuses a Live save without
     `confirmLive`.

The CRM's own save path pushes the change to GHL, as edits in the web app do.

### 3.4.3 Email: private equity outreach

The **PE outreach** page (sidebar, Email) is separate from the CRM's contacts. It has no sign-in:
it uses the **Gmail connector of the user's Claude** (claude.ai → Settings → Connectors → Gmail),
through Claude Code on the user's plan, and scans that Google account's whole inbox for messages
from private equity firms, family offices, search funds and other investors reaching out.
`services/email.service.js` does the work; the rules are in `lib/emailScan.js`. The app never holds
a Google password or token: Claude keeps the connection.

- **Connector check.** `claude mcp list` (cached 5 minutes, "Check again" refreshes) gives the
  "claude.ai Gmail" line's state (`connectorState`): connected, needs-auth, failed or missing. Scan
  is enabled only when it is connected.
- **Headless connectors.** In `claude -p`, claude.ai connectors load in the background and are not
  ready for the first turn, so every run sets `MCP_CONNECTION_NONBLOCKING=false`. Don't add
  `--strict-mcp-config`: it drops the connectors.
- **Read-only lockdown.** Each run has no built-in tools (`--tools ""`), allows only
  `search_threads` and `get_thread` (`GMAIL_READ_TOOLS`), refuses anything else without asking
  (`--permission-mode dontAsk --permission-prompts none`), plus `--restricted`, no slash commands
  and no saved session. Nothing can send, label, trash or draft.
- **What counts.** Two kinds of outreach (`SYSTEM`): investors (PE firms, family offices, search
  funds, independent sponsors…) wanting to invest in or buy a company, and deals being marketed
  (sell-side advisors, bankers, brokers with a teaser, CIM, NDA, IOI/LOI). Templated or short
  messages still count. Newsletters, announcement blasts, vendors and the mailbox's own domain don't.
- **Search** (`SEARCH_TERMS`): phrases ("private equity", "PE firm", "exclusive advisor"…) quoted,
  deal shorthand (CIM, IOI, LOI, EBITDA, teaser) as bare words. Searched in groups of 12
  (`TERM_GROUPS`): with a few dozen ORs in one query, Gmail stops matching them as written and
  returns most of the mailbox.
- **Scan, step 1: list.** The connector's search returns no page tokens and no dates, so the
  scan can't page. Claude Code runs each term group over the whole inbox, ids only, 50 at most
  (`listPrompt`, 12 searches a run). A search that returns 50 is split into two date halves
  (`after:`/`before:`) and searched again until each fits; a single day with 50 is kept and
  noted (`fullDays`). No mail is read here. A thread id carries its first message's time
  (`idTime`), which orders the list newest first.
- **Scan, step 2: read.** Claude Code opens 20 listed threads at a time (`readPrompt`,
  `get_thread` plain text) and answers each as likely, possible or no (`BATCH_SCHEMA`). The
  "Threads to read" limit takes the newest; empty reads them all.
- **Checking answers** (`cleanBatch`): ids must look like Gmail ids and are not repeated; only
  likely and possible are kept; the firm falls back to the sender's domain (`firmFromDomain`); the
  link is built from the thread id and the mailbox (`gmailLink`).
- **Results** stay in memory (lost on Clear or quit): searchable, filterable by match, each one
  shown in a dialog with Claude's summary and an "Open in Gmail" link, exportable as CSV
  (`resultsCsv`, formula cells defused).

**Contacts for the CRM.** Reading a thread also gives the sender's phone (from the signature, never
guessed) and a contact type (`contactType`: Buyer for investors and buy-side advisors, Referrer for
sell-side advisors, bankers and brokers presenting a deal, Seller for an owner offering their own
company). `crmContacts` (lib/emailScan.js) turns the results into one contact per sender in the
CRM's field names (`contact_name`, `email`, `phone`, `company_name`, `contact_type`): the newest
thread's details win and gaps are filled from older ones; a missing name is taken from an address
like jo.lee@…, else the contact is "incomplete" (the CRM requires a name). Each is matched by email
against the contacts downloaded on the Contacts page ("in-crm"). The page lists them under
"Contacts for the CRM" and exports the ones not yet in the CRM as CSV (`crmContactsCsv`).

**Add to CRM.** New senders can be corrected on the page (name, phone, company, type), ticked and
added to the CRM signed in to: `email.addToCrm` → `crm.createContacts`, one
`POST /desktop/contacts` each, the body cleaned by `newContactFields` (lib/crm.js; a name is
required) and tagged "PE outreach". Live asks for confirmation first. The CRM creates the contact
the way its "Add Contact" form does (source CRM, cached for the Contacts page, pushed to GHL), except
that an email already on file is answered with 409 and that contact is left unchanged. Added and
existing contacts join the downloaded list, so they show as already in the CRM. The endpoint needs
the Contacts "create" permission.

**Accounting** (sidebar → Finance). `billingOverview` in `crm.service.js` reads
`GET /desktop/billing/overview` with the signed-in session and adds the environment's name; nothing
is written to the CRM or Stripe, and Stripe's key stays on the CRM server. The page
(`features/accounting/accounting.js`, rules in `shared/lib/accounting.js`) shows summary cards per
currency, the overdue invoices (most overdue first), every invoice in the period with search and a
status filter, and payments recorded in the CRM. Links open Stripe's hosted invoice in the browser.
The sign-in profile carries `permissions.billing.view`; when it is false the sidebar hides the page.
A CRM without the endpoint answers 404 and the page says the CRM needs updating.

**Budget vs actual** (top of Accounting). Budgets and their expenses are typed in by hand and kept on
this computer in `userData/budgets.json`: nothing goes to the CRM and nothing is shared. Each budget
has an area (`AREAS`: overhead, marketing, job, other), a year, and budget lines (one per category,
or a single line). In the file they are called `projects`; ones saved before areas existed load as
jobs. A yearly budget only takes expenses dated in its year; a job is measured over its whole life
and counts in the year it is given (`checkExpenseYears`). `services/budget.service.js` reads and
writes the file (a temporary file then a rename, so a crash can't leave half a file; a file it can't
read is never overwritten). `lib/budget.js` cleans input (`parseAmount` reads "$1,250", "(40)" for a
credit), totals each budget and category (`summarize`: spending in a category with no budget line
shows as unbudgeted) and writes the CSV export (text a spreadsheet would run as a formula is prefixed
with `'`). Amounts are USD. The page part is `features/accounting/budget.js`.

**Total picture**. `totalPicture` adds the budgets up for a year: each area, the budgets under it, and
everything together. Clicking a budget shows its categories and expenses below the table. None of it
depends on Stripe or the CRM endpoint.

**Ask Qwen** (Accounting). `services/accountingAi.service.js` sends one chat call to Ollama with the
host and model from Settings, whatever research agent is chosen there, and streams the answer to the
page (`accounting:aiText`). The message holds the year's budgets and expenses and the Stripe overview
for the period shown, written out by `lib/accountingAi.js` with every total worked out first. It has
no tools and no web search, on purpose: accounts must not end up in search queries. It can't change
anything and nothing is saved. The panel says so when the model isn't local (`staysLocal`: a remote
Ollama host or an Ollama cloud model). The page part is `features/accounting/askQwen.js`.

### 3.4.4 Automatic start

**Settings → Automatic start** opens the app when the user signs in to the computer and runs the
chosen services, one after another (so the Claude plan isn't used by three things at once):

1. **Blue Book**: search (only with a location and trades set), fill details, find emails,
   research agent: the same jobs as Run jobs, through `jobs.runJob`, which waits for the process.
   "Companies per step" is their limit. The paid Claude API agent is skipped without a limit.
2. **CRM contacts**: an incremental sync, then the research agent (`contactResearch.start`,
   skipping contacts already edited in the CRM). Suggestions wait for review; nothing is saved.
3. **PE outreach**: the inbox scan (`email.start`).

- **At login.** Windows: `app.setLoginItemSettings` with `--autorun`. macOS: a LaunchAgent,
  `~/Library/LaunchAgents/com.meritage.desktop.autorun.plist` (RunAtLoad), because the login item
  API can't pass arguments there. A dev run gets the app folder as an argument too. The item is
  rewritten at each start so it follows the app if it moves. Saving with the box unticked removes it.
- **The run.** `index.js` sees `--autorun`, opens the window minimized and starts it once the page
  has loaded. It needs the saved CRM sign-in (`crm.verify`); otherwise nothing runs. A failed step
  is marked and the next one still runs. A notification sums it up; Run now does the same on demand.
- **Schedule.** Optional: weekdays and a local time (`autorun.schedule`, off by default, Mon–Fri
  07:00). Checked every minute while the app is open; runs at most once a day (the date is kept in
  `heartbeat.json`) and catches up later that day if the computer was off or asleep. A sleeping Mac
  doesn't fire it: Orchard notices the missing check-in.
- **Check-in.** After every run (login, schedule, Run now) `POST /desktop/checkins` with
  `{ job: "bluebook", status: ok|partial|failed, started_at, finished_at, host, metrics, steps, note? }`.
  `metrics` (records_processed, new_records, emails_found, verified_emails) are summed from each Blue
  Book step's `BLUEBOOK_RESULT` line (see `RESULT_PREFIX` in `bluebook-search.ts` for what counts as
  verified). A failed check-in is only shown on the card; signed out, it is skipped.
- **Missed runs.** `heartbeat.service.js` polls `GET /desktop/heartbeats`; a missed job gets one
  notification a day, and the Run page header shows the last check-in. An older CRM (404) shows nothing.
- **One copy.** `requestSingleInstanceLock`: opening the app while it runs shows that window.

### 3.4.5 Updates

`services/updater.service.js` (electron-updater) reads the newest GitHub Release at startup, every
hour while the app is open, when the window is focused again (at most every 10 minutes,
`lib/updates.js`), and from **Check for updates** in the sidebar. It only runs in the installed app.
Every change of state goes to the page as `update:status`; `features/updates.js` shows the banner
above the page and the version line. On Windows the update downloads in the background and installs on
"Restart now" or the next quit; with a job, research run or scan going, `install` first returns what
would be stopped so the page can ask. On a Mac the button opens the release page (the app is not
signed, so it can't replace itself).

A release needs a plain version (`0.2.1`, not `0.2.1-windows`, which ranks below it) and, attached to
it, the installer, its `.blockmap` and `latest.yml` (Windows), the DMGs and `latest-mac.yml` (Mac).
`dist/` stays out of Git.

### 3.5 External tools

| Tool | Service | Used for | Installed with |
| --- | --- | --- | --- |
| PostgreSQL 17 | `postgres.service.js` | The database | winget `PostgreSQL.PostgreSQL.17` (unattended, password typed in Settings) / `brew install postgresql@17` |
| Ollama + Qwen | `ollama.service.js` | The Qwen research agent | winget `Ollama.Ollama` / `brew install ollama`; model via Ollama's `/api/pull` |
| Claude Code | `claude-code.service.js` | The default research agent (the user's Claude plan) | Not installed by the app; it finds `claude` the way the agent does (`findClaudeCode`) |
| Node.js LTS | `node.service.js` | Optional: running scripts from a terminal | winget `OpenJS.NodeJS.LTS` / `brew install node` |
| Homebrew | `system.service.js` | Installing the others on a Mac | Opens Terminal with Homebrew's installer (it needs the Mac password) |

---

## 4. Renderer: `src/renderer/`

### 4.1 Data flow

```
main.js (navigation, startup, job-exit wiring)
   │
   ├─► features/<feature>/*.js ─► api.js (window.api) ──IPC──► main process
   │        │
   │        └─► shared/lib/*.js   pure rules: tool status, provider text, formatting
   │
   └─◄ api.onOutput / api.onExit  (job events from the main process)
```

- **`api.js`** is the single client: it re-exports `window.api` (from `preload.js`) and
  `errorText`, which strips Electron's "Error invoking remote method" prefix. Nothing else
  touches `window.api`.
- **Features** own one page or panel each. They load their data, render it with the DOM helpers,
  and wire their own buttons. Cross-feature wiring (what happens when a job ends, what to refresh
  after a save) lives in `main.js`, so features don't import each other in circles.
- **`shared/lib/`** holds pure functions: given the data, they return what to show. For
  example, `toolStatus.js` returns `{ dot, text, buttons }` for each Required tools row. Put new
  display rules here, not inside a feature, so they can be tested without a DOM.
- **Errors** show in the page's notice box (`showError`), or in the log for job and install
  failures. Settings keeps the form filled in when a save fails.

### 4.2 Folders

| Path | What lives there |
| --- | --- |
| `index.html`, `styles.css` | The four views (`#view-run`, `#view-companies`, `#view-settings`, `#view-contacts` with its edit `<dialog>`) and all styles. The CSP allows only the app's own scripts and styles |
| `main.js` | Entry point (`<script type="module">`): navigation, startup loads, `onExit` handling (PostgreSQL installed → set up the database; Ollama installed → start it and download Qwen) |
| `api.js` | The single bridge to the main process |
| `shared/dom.js` | `$`, `$$`, `el`, `show`, `showError` |
| `shared/state.js` | The little shared UI state (the chosen research agent) |
| `shared/lib/` | Pure rules: `toolStatus.js`, `provider.js` (agent card text, the Claude API cost question), `format.js`, `accounting.js` (money, filtering, summary cards), `heartbeatText.js` (the Run page heartbeat line) |
| `features/run-jobs/` | `runJobs.js` (count tiles, job cards, trade/location suggestions), `jobs.js` (start, "Running: …" status), `log.js` (the output log, mirrored to Settings during installs), `heartbeat.js` (the "Orchard: last check-in" line) |
| `features/companies/` | The Companies table, search, filter, paging, CSV export |
| `features/auth/` | The CRM sign-in screen shown first (environment, email, password), the startup check, the sidebar account block and Sign out |
| `features/email/` | The PE outreach page: Gmail connector state, scan progress, results table, message dialog, CSV export |
| `features/accounting/` | The Accounting page: budget vs actual (`budget.js`: total picture, categories and expenses, entry dialogs, CSV), then Stripe totals, overdue invoices, invoice list (search, status), payments recorded in the CRM (the Stripe part is read-only) |
| `features/contacts/` | The Contacts table (search, type filter, paging, Sync), the edit dialog, the research agent dialog (`research.js`) |
| `features/settings/` | `requiredTools.js` (tool rows, install buttons, the Run jobs warning), `settingsForm.js` (connection and research agent form), `autorun.js` (the Automatic start card) |

### 4.3 Conventions

- Plain JavaScript ES modules, loaded straight from disk with no bundler. Imports use relative
  paths with the `.js` extension.
- File names are `camelCase.js` in the renderer; `name.service.js` for main-process services.
- Each file starts with a comment saying what it is for.
- Build DOM with `el()` and set text with `textContent`. Never use `innerHTML` with data.
- Only one process runs at a time: `setRunning` disables every start button (`START_BUTTONS` in
  `jobs.js`). Add new start buttons to that list.

---

## 5. The Blue Book scripts: `bluebook/`

| File | What it does |
| --- | --- |
| `bluebook-search.ts` | Steps 1–3 and `--setup`: search The Blue Book, fill profile details, find emails on company websites. Exports the trade/region tables the Search card suggests, and `parseEmails` / `normalizeWebsite` |
| `bluebook-agent.ts` | Step 4: the research agent, with three providers (Claude Code, Claude API, Qwen). Details in [devguide-research-agent.md](devguide-research-agent.md) |
| `SETUP-MAC.md` | Manual Mac setup from the standalone project |

`scripts/build-bluebook.mjs` compiles them with esbuild to `out/bluebook/*.mjs`, **transpiling
only, without bundling**, so each script's `import.meta.url === argv[1]` main guard keeps working.
The app runs them with Electron's built-in Node.js (`ELECTRON_RUN_AS_NODE=1`), so users need no
separate Node.js. They're type-checked by `npm run typecheck` (strict).

---

## 6. Where to change things

| To change… | Look in |
| --- | --- |
| What a job runs, or a new job option | `src/main/lib/jobs.js` (`buildJob`), the card in `index.html`, the script's options |
| The Run jobs counts | `stats()` in `companies.service.js`; keep it in step with the scripts' `WHERE` clauses (3.3) |
| Companies list columns or filters | `lib/companies.js` (`companyQuery`, `FILTERS`, `CSV_COLUMNS`), the table in `index.html`, `features/companies/companies.js` |
| A new setting | `lib/settings.js` (`defaultSettings`, `PLAIN` or `SECRETS`, `applyInput`, and `scriptEnv` if the scripts need it), the form in `index.html`, `features/settings/settingsForm.js` |
| A Required tools row's wording or buttons | `shared/lib/toolStatus.js` (and its test) |
| How a tool is found or installed | `src/main/services/tools/<tool>.service.js` |
| The research agent's prompt, tools or providers | `bluebook/bluebook-agent.ts`; see the dev guide |
| A new IPC call | a service method, a route in `ipc.js`, a line in `preload.js` |
| Contact fields the app shows or edits | `EDITABLE` in `src/main/lib/crm.js`, the dialog in `index.html`, `features/contacts/contacts.js`; the CRM side is `DesktopContactService` / `DesktopContactUpdateRequest` in `crm_api` |
| The Contacts research agent: prompt, which contacts, what it may change | `src/main/lib/contactResearch.js`; the run in `services/contactResearch.service.js`; the dialog in `features/contacts/research.js` |
| What counts as PE outreach on the Email page | `SEARCH_TERMS`, `SYSTEM` and `readPrompt` in `src/main/lib/emailScan.js` (and its test) |
| What the Accounting page shows | `shared/lib/accounting.js` (and its test), `features/accounting/accounting.js`; the data is `DealBillingController::overview` / `StripeBillingService::overview` in `crm_api`, reached through `DesktopBillingController` |
| Budget areas and categories, how budget vs actual is totalled, its CSV | `src/main/lib/budget.js` (and its test); the page is `features/accounting/budget.js` |
| What Qwen is told about the accounts, and its rules | `src/main/lib/accountingAi.js` (and its test) |
| What the installer includes | `build` in `package.json` |

---

## 7. Tests

```bash
npm test                                # Vitest: every __tests__/*.spec.ts
npm test -- src/main/lib/__tests__/jobs.spec.ts   # one file
```

Tests sit next to the code in `__tests__/`, and cover the pure rules only: `src/main/lib/`,
`src/renderer/shared/lib/`, and the agent's `clean` and search-page parsers. They need no
Electron, database or network. Keep new rules in those `lib` folders so they can be tested the
same way.

`npm test` runs `scripts/test.mjs` rather than `vitest` directly. On Windows, a folder path with
a lowercase drive letter (`c:\…`, as VS Code's terminal opens it) makes Vitest load itself twice
and fail every suite with *Cannot read properties of undefined (reading 'config')*. The script
starts Vitest with the drive letter in capitals.

---

## 8. How this maps onto project-standards.md

[project-standards.md](project-standards.md) is the CRM's rule book for Laravel + SPA projects. In
this app:

| Standard | Here |
| --- | --- |
| §1 Repository: app folders + `docs/` + `README.md` | `src/main/` (backend), `src/renderer/` (front end), `bluebook/`, `docs/`. Build output (`out/`, `dist/`) and `node_modules/` are ignored. `package-lock.json` is the only lock file; use `npm ci` |
| §2.1 Layers: route → controller → service → repository | `ipc.js` (routes, thin) → services → `lib/` and `pg`. There's no repository layer: the app only reads, through a few queries in `companies.service.js` |
| §2.3 Validation | Every IPC input is checked in the main process: `buildJob` allows known jobs only, `applyInput` normalises settings, `checkPgPassword` limits the installer's password, `shell:open` accepts web addresses only |
| §2.7 Configuration | Keys come from Settings (encrypted) or the environment, never from code. Nothing secret reaches the page |
| §3.1 Front end structure | `features/`, `shared/`, one client (`api.js`) |
| §3.2 Logic out of components | Display rules in `shared/lib/`, tested |
| §5 Tests | Vitest, `npm test` |
| §8 Git | Branch from `master`; commit messages say what changed and why |

**Exceptions** (each a known gap, not a choice to copy):

- **JavaScript, not strict TypeScript, in `src/`** (§3.1.1). The app has no bundler, so the
  renderer loads ES modules straight from disk. Only `bluebook/` is strict TypeScript. Moving
  `src/` to TypeScript means adding an esbuild step for the main process, preload and renderer.
- **No linter or formatter yet** (§6). There's no ESLint or Prettier config, and no CI.
- **No Laravel rules apply** (§2.2, 2.4–2.6, 7.1–7.4). There's no HTTP API, no ORM, no queue and
  no web authentication. The Blue Book scripts own the database schema.
