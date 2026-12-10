# Meritage Desktop

Electron app for running the Blue Book project from a UI instead of the command line.

- **Run jobs**: the four pipeline steps (search, fill details, find emails, research agent) plus database setup, with live output and a Stop button. Database counts show what each step still has to do.
- **Companies**: browse, search and filter the `bluebook` database, open profiles and websites, export to CSV.
- **Settings**: **Required tools** (see below), PostgreSQL connection string, optional Node.js path, and the research agent's model with its keys (stored encrypted with the OS keychain).

## Required tools

Settings → **Required tools** checks what's installed on this computer and has an install button for anything missing. Install output shows right there (and in the Run jobs log). Run jobs shows a warning with an **Open Settings** button when something it needs is missing.

| Tool | Needed for | Installs with |
|---|---|---|
| PostgreSQL 17 | Always: the database | winget on Windows, with a password you type, saved into the connection string; Homebrew on a Mac. Afterwards the app runs "Set up database". |
| Ollama + Qwen | Only when the research agent is set to Qwen | winget (Windows) or Homebrew (Mac); then the app starts Ollama and downloads the Qwen model (several GB). |
| Node.js LTS | Optional: only to run the Blue Book scripts from a terminal | winget (Windows) or Homebrew (Mac). The app itself uses the Node.js built into it. |

On a Mac without Homebrew, an **Install Homebrew** button opens Terminal with Homebrew's own installer, because it asks for your Mac password. Windows asks for permission (UAC) when an installer needs it.

## Research agent: Claude or Qwen

Settings → **Research agent model** picks what runs step 4:

- **Claude** (default): the Anthropic API with Claude's own web search and page fetching. Needs an Anthropic API key, and costs money per company.
- **Qwen**: a Qwen model running on this computer with [Ollama](https://ollama.com), so there's no per-use model cost. Qwen searches with Ollama's web search API, which needs a free Ollama API key (ollama.com/settings/keys), and pages are opened by the app itself. The default model is `qwen3.5:9b`; any Ollama model that supports tools works. Without a GPU it's slow: a few minutes per company.

From the command line: `node out/bluebook/bluebook-agent.mjs --provider qwen` (with `OLLAMA_API_KEY`, and optionally `QWEN_MODEL` and `OLLAMA_HOST`, set).

## The Blue Book scripts

The Blue Book scripts are kept in [bluebook/](bluebook/) (copied from the standalone `../bluebook` project; edit them here). `npm run build:bluebook` compiles them to plain JavaScript in `out/bluebook/`. The app runs that compiled output with the Node.js built into Electron, so neither `tsx` nor any per-OS binary is needed once it's installed. Trade and location suggestions are read from the compiled search script, so they stay in sync with it.

## Develop

```bash
npm install
npm start        # compiles the Blue Book scripts, then opens the app
```

A running PostgreSQL server is still needed; install it from Settings → Required tools, or by hand ([bluebook/SETUP-MAC.md](bluebook/SETUP-MAC.md) covers a manual Mac setup).

## Build an installer

```bash
npm run dist:win   # Windows: dist/Meritage Desktop Setup <version>.exe
npm run dist:mac   # macOS, run on a Mac: dist/Meritage Desktop-<version>-arm64.dmg and -x64.dmg
```

Each installer has to be built on its own OS. Run `npm install` on that machine rather than copying `node_modules` across.

The builds are not code-signed. Windows SmartScreen shows "Windows protected your PC" (choose **More info → Run anyway**). On a Mac (macOS 15 and later), the first launch is blocked: open **System Settings → Privacy & Security** and click **Open Anyway**. Signing needs a Windows code-signing certificate or an Apple Developer ID; electron-builder picks them up from its usual `CSC_LINK` / `CSC_KEY_PASSWORD` environment variables.
