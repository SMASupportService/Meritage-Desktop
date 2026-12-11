# Dev guide: the research agent

Step 4 of the pipeline. For each company the earlier steps couldn't complete (no website, or a
website with no email), a model searches the web, opens pages, and returns the company's official
website and published email addresses. The script saves only what it's confident about.

Code: [bluebook/bluebook-agent.ts](../bluebook/bluebook-agent.ts). It's run by the **Run agent**
card (job `agent`) or from a terminal (`scripts/agent.mjs`).

---

## 1. Providers

Settings → **Research agent model** picks one. The app passes it to the script as
`AGENT_PROVIDER`; from a terminal use `--provider`.

| Provider | Value | Cost | How it searches | Needs |
| --- | --- | --- | --- | --- |
| Claude through Claude Code (default) | `claude-code` | No API cost; uses the Claude plan's usage limits | Claude Code's own `WebSearch` / `WebFetch` | [Claude Code](https://claude.com/claude-code) installed and signed in once (`claude` in a terminal) |
| Qwen | `qwen` | Free (runs locally) | `web_search` + `web_fetch` tools the script provides (section 3) | Ollama and the model (Settings → Required tools installs both) |
| Claude API | `claude` | Per company: tokens plus $10 per 1,000 searches | Anthropic's server-side web search and fetch tools | `ANTHROPIC_API_KEY` |

Only the Claude API asks for confirmation before running (`costQuestion` in
`src/renderer/shared/lib/provider.js`).

### Claude Code

`researchClaudeCode` runs `claude -p` once per company with:

- `--tools WebSearch,WebFetch` and `--allowedTools` set to the same two tools. Nothing else is
  available: no shell, no file access.
- `--system-prompt` set to the same prompt as the API path, and `--json-schema` built from the
  `Finding` zod schema, so the answer comes back structured (`structured_output`).
- `--strict-mcp-config --setting-sources "" --disable-slash-commands --no-session-persistence`,
  run in the temp folder, so the user's own settings, plugins and project files play no part.
- `--model` from `CLAUDE_CODE_MODEL` (Settings: plan default, Sonnet, Opus or Haiku).

**Billing:** the child process gets the environment **without** `ANTHROPIC_API_KEY` and
`ANTHROPIC_AUTH_TOKEN`. Claude Code then uses the signed-in plan. If either were passed through,
it would bill the API instead.

- `findClaudeCode` looks for `claude` in this order: `CLAUDE_PATH`, then `PATH`, then
  `~/.local/bin`, then winget's package folder. On a Mac it also checks Homebrew. As a last resort
  it runs the npm package's `cli.js` with this Node.js.
- Settings uses the same function to show whether Claude Code is installed.
- A sign-in failure or a usage limit stops the run (`FatalError`). Other errors skip the company,
  and the next run retries it.

### Qwen

`researchQwen` runs a tool-calling loop against Ollama's `/api/chat`, with at most 10 rounds.
After the loop it asks once more for the final answer, using `format` set to the JSON schema and
`think: false`. It makes that a separate call because Ollama can't constrain the output and call
tools in the same request.

| Variable | Default |
| --- | --- |
| `OLLAMA_HOST` | `http://localhost:11434` |
| `QWEN_MODEL` | `qwen3.5:9b` (any Ollama model with tool support) |
| `QWEN_SEARCH` | `ollama` when `OLLAMA_API_KEY` is set, otherwise `free` |

Without a GPU, a 9B model takes a few minutes per company.

---

## 2. What gets saved

The model returns a `Finding`: `website`, `emails`, `confidence` (`high` / `medium` / `low` /
`none`), `sources` and `notes`. `clean()` then decides what's kept:

- The website and emails are kept only when confidence is high or medium.
- `thebluebook.com` is never saved as a website. Emails must be well-formed; they're lower-cased
  and de-duplicated, with at most 10 kept.
- The update fills **empty** fields only (`COALESCE`); it never overwrites a website or emails
  already saved.
- `agent_checked_at`, `agent_confidence`, `agent_notes` and `agent_sources` are always written,
  so a company is not researched again unless `--recheck` is passed. A company with no answer
  (an error, or a refusal) is left unchecked so the next run retries it.

The system prompt (`SYSTEM`) forbids guessed addresses such as `info@` plus the domain. Only
addresses seen on a page count.

---

## 3. Qwen's web search

| `QWEN_SEARCH` | Source | Notes |
| --- | --- | --- |
| `ollama` | Ollama's web search API (`ollama.com/api/web_search`) | Needs `OLLAMA_API_KEY`, free with an ollama.com account. A refused key or rate limit stops the run |
| `free` | DuckDuckGo's lite page, then Brave Search if DuckDuckGo refuses | No key. One search at a time, 3 s apart. **These sites block scripts after a few dozen searches.** When both refuse, the run stops with a message. It doesn't retry or try other sites |

The page parsers are pure functions (`parseDuckDuckGo`, `parseBrave`) with tests in
`bluebook/__tests__/agent.spec.ts`. When a site changes its HTML, update the parser and its test
fixture together.

`web_fetch` is the script's own: a 20 s fetch, then `parseEmails` from the search script, the
page's contact and about links, and up to 6,000 characters of text.

---

## 4. Running it from a terminal

```bash
npm run agent:claude -- --limit 5    # Claude through Claude Code
npm run agent:qwen -- --limit 5      # Qwen
npm run agent -- --provider claude   # Claude API
```

Options: `--limit N`, `--concurrency N` (default 3), `--recheck`, `--db URL`.

- These commands need Node.js 20 or later. Each one compiles the scripts, then runs
  `scripts/agent.mjs`, which reads the app's `settings.json` for the database URL, the Qwen
  model, host and search choice, and the Claude model, and starts the agent.
- Environment variables override those settings.
- The app's saved keys are encrypted and can't be read here, so set `OLLAMA_API_KEY` or
  `ANTHROPIC_API_KEY` in the terminal when needed.
- `--limit 0` checks the setup (the provider is found, the database connects) without researching
  anything.
