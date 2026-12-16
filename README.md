# Meritage Desktop

Electron app for running the Blue Book project from a UI instead of the command line.

- **Run jobs**: the four pipeline steps (search, fill details, find emails, research agent) plus database setup, with live output and a Stop button. Database counts show what each step still has to do.
- **Companies**: browse, search and filter the `bluebook` database, open profiles and websites, export to CSV.
- **Sign-in**: the app opens on a sign-in screen; use your Orchard CRM account (Live, Staging or Development). Everything else is locked until you sign in. Needs the CRM's `/api/v1/desktop` endpoints, which are in the CRM project; see [docs/code-structure.md §3.4.1](docs/code-structure.md#341-orchard-crm-sign-in-and-contacts).
- **Contacts** (CRM): download every contact, search, filter by type and edit.
- **Research agent** (Contacts page): Claude Code finds missing emails and phone numbers by company name and suggests Referrer, Seller or Buyer from the deal history and notes. You approve each change, then save it to Live, Staging or Development (Live asks first). Needs Claude Code signed in.
- **PE outreach** (Email): scans the inbox of the Google account connected to your Claude (claude.ai → Settings → Connectors → Gmail) for private equity outreach, through Claude Code on your plan and read-only. No sign-in in the app. Browse the matches, open each in Gmail, export CSV. The senders are prepared as CRM contacts (name, email, phone, company, contact type), checked against the CRM; the new ones can be corrected and added to the CRM (tagged "PE outreach") or exported as CSV.
- **Accounting** (Finance): the CRM's Stripe billing, read-only: billed, paid, outstanding and received totals, monthly recurring revenue, overdue invoices, every invoice in the period with its deal, and payments recorded in the CRM. Shown to users with "Billing" switched on in the CRM.
- **Budget vs actual** (top of Accounting): set budgets for overhead, marketing, each job or anything else (by category or one total), log expenses, and see spent, remaining and percent used, with overspending in red. Shows the total picture for a year. Entered by hand and saved on this computer only for now; export to CSV.
- **Ask Qwen** (Accounting): a summary of the accounts, or answers to questions about them, from the Qwen model on this computer. No web search, and it can't change anything.
- **Updates**: the installed app looks for a new version at startup and every hour, and shows a banner when there is one. Windows installs it on restart; on a Mac the button opens the download. The version and **Check for updates** are at the bottom of the sidebar.
- **Automatic start** (Settings): open the app when you sign in to Windows or macOS and run the Blue Book jobs, the CRM contacts research agent and the PE outreach scan, one after another, with a notification at the end.
- **Settings**: **Required tools** (below), the PostgreSQL connection string, an optional Node.js path, and the research agent with its keys (stored encrypted with the OS keychain). The agent runs on your Claude plan through Claude Code, on Qwen locally, or on the paid Claude API.

Developer docs are in [docs/](docs/README.md): start with [docs/code-structure.md](docs/code-structure.md).

## Run it

```bash
npm ci             # install exactly what package-lock.json lists
cp .env.example .env   # optional: pick the CRM environment (live, staging, development)
npm start          # compile the Blue Book scripts, then open the app
npm test           # unit tests
npm run typecheck  # type-check the Blue Book scripts
```

A running PostgreSQL server is needed. Install it from Settings → Required tools, or by hand ([bluebook/SETUP-MAC.md](bluebook/SETUP-MAC.md) covers a manual Mac setup).

Research agent from a terminal (details in [docs/devguide-research-agent.md](docs/devguide-research-agent.md)):

```bash
npm run agent:claude -- --limit 5   # Claude through Claude Code (your Claude plan)
npm run agent:qwen -- --limit 5     # Qwen on this computer
```

## Required tools

Settings → **Required tools** checks what's installed on this computer and has an install button for anything missing. Install output shows right there (and in the Run jobs log). Run jobs shows a warning with an **Open Settings** button when something it needs is missing.

| Tool | Needed for | Installs with |
|---|---|---|
| PostgreSQL 17 | Always: the database | winget on Windows, with a password you type, saved into the connection string; Homebrew on a Mac. Afterwards the app runs "Set up database". |
| Claude Code | When the research agent is set to Claude Code (the default) | Not installed by the app: get it from claude.com/claude-code and run `claude` once to sign in. |
| Ollama + Qwen | When the research agent is set to Qwen | winget (Windows) or Homebrew (Mac); then the app starts Ollama and downloads the Qwen model (several GB). |
| Node.js LTS | Optional: only to run the scripts from a terminal | winget (Windows) or Homebrew (Mac). The app itself uses the Node.js built into it. |

On a Mac without Homebrew, an **Install Homebrew** button opens Terminal with Homebrew's own installer, because it asks for your Mac password. Windows asks for permission (UAC) when an installer needs it.

## Build an installer

```bash
npm run dist:win   # Windows: dist/Meritage Desktop Setup <version>.exe
npm run dist:mac   # macOS, run on a Mac: dist/Meritage Desktop-<version>-arm64.dmg and -x64.dmg
```

Each installer has to be built on its own OS. Run `npm ci` on that machine rather than copying `node_modules` across.

The builds are not code-signed. Windows SmartScreen shows "Windows protected your PC" (choose **More info → Run anyway**). On a Mac (macOS 15 and later), the first launch is blocked: open **System Settings → Privacy & Security** and click **Open Anyway**. Signing needs a Windows code-signing certificate or an Apple Developer ID; electron-builder picks them up from its usual `CSC_LINK` / `CSC_KEY_PASSWORD` environment variables.
