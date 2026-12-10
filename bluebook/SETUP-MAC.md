# Mac setup: PostgreSQL, nvm, Node and Yarn

Instructions for an AI coding agent (Claude Code, OpenClaw or similar) setting up a Mac to run this project. Work through the steps in order. Every step starts with a check, so the whole file is safe to run again on a Mac that is partly set up.

## Rules

- Run the check in each step first. Skip the install if the check already passes.
- Do not use `sudo` unless a step says to. Homebrew, nvm, Node and Yarn all install as the normal user.
- If a command asks for a password or a confirmation you cannot give, stop. Ask the user to run that one command in their own Terminal, then carry on once they confirm.
- Do not change `~/.zshrc` beyond the lines given below, and do not delete existing databases, Node versions or global packages.
- Open a new shell, or `source ~/.zshrc`, after any step that changes it, so later checks see the new PATH.
- Report what you installed, what was already there, and any step that failed with its error output.

## 1. Xcode Command Line Tools

Homebrew and nvm need them.

```bash
xcode-select -p
```

If that prints a path, skip this step. Otherwise run `xcode-select --install`. It opens a macOS dialog, so ask the user to click **Install** and tell you when it has finished.

## 2. Homebrew

```bash
command -v brew && brew --version
```

If Homebrew is missing, the installer needs the user's password, so ask the user to run it in their own Terminal:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

On Apple Silicon (M1 and later), Homebrew lives in `/opt/homebrew`. If `brew` is still not found after the install, add it to the shell:

```bash
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"
```

On Intel Macs it lives in `/usr/local` and is usually on the PATH already.

## 3. PostgreSQL

```bash
command -v psql && psql --version
brew services list | grep postgresql
```

If `psql` is missing, install PostgreSQL 17 and start it as a background service that also starts at login:

```bash
brew install postgresql@17
brew services start postgresql@17
```

`postgresql@17` is keg-only, so put its tools on the PATH:

```bash
echo 'export PATH="$(brew --prefix postgresql@17)/bin:$PATH"' >> ~/.zshrc
export PATH="$(brew --prefix postgresql@17)/bin:$PATH"
```

Homebrew names the database superuser after the macOS user, but this project connects as `postgres` (`postgres://postgres@localhost:5432/bluebook`). Create that role if it doesn't exist:

```bash
psql -d postgres -tAc "select 1 from pg_roles where rolname = 'postgres'" | grep -q 1 \
  || createuser -s postgres
```

Check that the connection works. No password is needed, because Homebrew's PostgreSQL trusts local connections:

```bash
psql -U postgres -d postgres -c "select version();"
```

If the connection is refused, the service isn't running. `brew services restart postgresql@17` restarts it, and the log is at `$(brew --prefix)/var/log/postgresql@17.log`.

You don't need to create the `bluebook` database. The project creates it on first run (step 7).

## 4. nvm (Node Version Manager)

```bash
command -v nvm || [ -s "$HOME/.nvm/nvm.sh" ] && echo "nvm installed"
```

`nvm` is a shell function, not a program, so `command -v nvm` only finds it once `~/.nvm/nvm.sh` has been loaded.

Install with the official script. Do not use `brew install nvm`, which nvm doesn't support. Find the latest release tag first rather than hard-coding one:

```bash
NVM_VERSION=$(curl -fsSL https://api.github.com/repos/nvm-sh/nvm/releases/latest | grep '"tag_name"' | cut -d '"' -f 4)
echo "Installing nvm $NVM_VERSION"
curl -o- "https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh" | bash
```

The script adds its loader to `~/.zshrc`. Load it into the current shell:

```bash
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
nvm --version
```

## 5. Node.js 24

This project is developed on Node 24.

```bash
node -v
```

If it doesn't print `v24.x`, install Node 24 and make it the default:

```bash
nvm install 24
nvm alias default 24
nvm use 24
node -v && npm -v
```

If a Homebrew Node is also installed (`brew list node`), leave it alone. nvm's Node comes first on the PATH once nvm is loaded.

## 6. Yarn

This project's `yarn.lock` is a v1 lockfile, so install Yarn Classic (1.x):

```bash
yarn --version
```

If Yarn is missing, install it globally into the nvm-managed Node. No `sudo` is needed:

```bash
npm install -g yarn
yarn --version
```

Global npm packages belong to one Node version. If you later run `nvm install` for another Node version, install Yarn again under it.

## 7. Project setup and check

From the project folder (the one holding `package.json`):

```bash
yarn install
yarn typecheck
yarn db:setup
```

`yarn db:setup` creates the `bluebook` database and its tables. Confirm they exist:

```bash
psql -U postgres -d bluebook -c "\dt"
```

The output should list `companies`, `company_listings` and `company_trades`.

The project has both `yarn.lock` and `package-lock.json`. Pick one package manager and use it consistently; this guide uses Yarn.

### Optional: the research agent

`yarn agent` (`bluebook-agent.ts`) calls the Claude API, which costs money. It needs Claude Console credentials. The simplest way is to sign in with `ant auth login`; otherwise set an API key:

```bash
echo 'export ANTHROPIC_API_KEY="..."' >> ~/.zshrc
```

Ask the user for this. Never invent a key or copy one from another machine. Leave the agent unconfigured unless the user asks for it.

## 8. Final check

Run these in a new Terminal window, so they test what a fresh shell sees:

```bash
brew --version
psql --version
psql -U postgres -d bluebook -c "select count(*) from companies;"
nvm --version
node -v        # v24.x
yarn --version # 1.x
```

Tell the user which steps were already done, what you installed, and any check that failed.
