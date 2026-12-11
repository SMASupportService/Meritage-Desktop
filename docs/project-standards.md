# Project Standards: Laravel + Vue / React / Angular

Rules for every new project with a Laravel API and a single-page front end. They are written as
**MUST** / **MUST NOT**. A rule is broken only with a written reason in the pull request that
breaks it.

Most rules here come from problems we have actually hit. Where that history matters, it is
noted under *Why*.

---

## 1. Repository

1. **MUST** keep the API and the front end as sibling folders in one repository:
   ```
   project/
   ├── api/        Laravel
   ├── web/        Vue, React or Angular
   ├── docs/       code-structure.md + one guide per larger feature
   └── README.md   how to run both, in under 10 commands
   ```
2. **MUST NOT** commit build output (`dist/`, `build/`, `public/build/`), `vendor/`,
   `node_modules/`, `.env`, or `bootstrap/cache/*.php`. Add them to `.gitignore` in the first
   commit.
   *Why:* a committed `dist/` shows up in every search with stale code.
3. **MUST** commit lock files (`composer.lock`, `package-lock.json`) and install with
   `composer install` / `npm ci` in CI.
4. **MUST** add development-only packages as dev dependencies (`composer require --dev`,
   `npm install -D`): test runners, linters, type checkers.
5. **MUST** keep `.env.example` complete. Every variable the app reads is listed, with a safe
   local default and a one-line comment.
6. **MUST** write `docs/code-structure.md` before the second developer joins, and update it in
   the same pull request as any structural change.

---

## 2. Backend: Laravel

### 2.1 Layers

Every request follows one path:

```
routes/api.php ─► FormRequest ─► Controller ─► Service ─► Repository ─► Model ─► Database
```

1. **Controllers MUST** only validate (through a FormRequest), call **one** service method, and
   return a response. No queries, no business rules, no calls to external APIs.
2. **Services MUST** hold all business logic and **MUST** receive their dependencies through
   the constructor (`public function __construct(private ContactService $contacts)`).
   **MUST NOT** call `new SomeService()` or `new Repository(new Model())` inside a service.
   *Why:* constructed-inside dependencies cannot be mocked, so the service cannot be unit
   tested.
3. **Repositories MUST** hold the data access for their model (queries, creates, updates,
   deletes) and nothing else: no business rules, no calls to other services or external APIs.
   Services **MUST** read and write through the repository, receiving it through the
   constructor like any other dependency, rather than querying the model directly.
   - Every repository **MUST** extend `BaseRepository`
     (`app/Repository/V1/BaseRepository.php`, which implements
     `Contract/IBaseRepository`) and pass its model to the parent constructor. The common
     operations (`all`, `find`, `findByField`, `create`, `update`, `delete`, `count`, …) come
     from the base and **MUST NOT** be rewritten in a child.
   - A child repository **MUST** add only the queries specific to its model. A query that
     two or more repositories need **MUST** be moved up into `BaseRepository` (and
     `IBaseRepository`) instead of being copied.

   ```php
   class ContactRepository extends BaseRepository
   {
       public function __construct()
       {
           parent::__construct(new Contact());
       }

       /** Only what is specific to contacts lives here. */
       public function findByEmail(string $email): ?Contact
       {
           return $this->findByField('email', $email);
       }
   }
   ```
4. **MUST** wrap writes that touch more than one table in `DB::transaction()`.
5. **MUST** put every external integration (payments, email, CRM sync, storage) behind its own
   service class, with keys read from `config/services.php`, never from `env()` outside
   `config/`.

### 2.2 Folders

1. **MUST** use Laravel's default locations: FormRequests in `app/Http/Requests/`, services in
   `app/Services/`, jobs in `app/Jobs/`. **MUST NOT** create a second folder for the same kind of
   class.
   *Why:* we have two request folders (`app/Request/` and `app/Http/Requests/`), and every
   validation fix starts with searching both.
2. Group by feature once a folder passes about 20 files (`app/Services/Billing/`,
   `app/Http/Controllers/Billing/`).
3. **MUST NOT** version folders (`V1/`) unless two API versions actually run side by side.
   Version the route prefix instead.

### 2.3 Validation

1. **MUST** validate every write in a FormRequest. **MUST NOT** call `$request->all()`; use
   `$request->validated()`.
2. **MUST** let update rules ignore the record's own unchanged values. A unique rule on update
   uses `Rule::unique(...)->ignore($id)`, and **MUST** be tested with a record whose value
   already exists elsewhere.
   *Why:* contact edits failed with "email already taken" on the contact's own, unchanged
   email.
3. **MUST** keep one source of truth for an enum-like list (statuses, stages, types): a PHP
   `enum` or a database table, exposed to the front end through the API. **MUST NOT** copy the
   list into front-end code.
   *Why:* target-list statuses lived in two hand-kept lists that had to be renamed together.

### 2.4 Database

1. **MUST** enforce data rules in the schema, not only in validation: `unique` indexes, foreign
   keys, `NOT NULL`. Imports, jobs and console commands skip FormRequests.
   *Why:* imports put 3,342 duplicated emails into a table that validation claimed was unique.
2. **MUST** link tables by primary key (`opportunity_id` → `opportunities.id`). **MUST NOT**
   join on a human-facing code or reference number.
3. **MUST** give each real field its own column. **MUST NOT** put fields you will filter, sort,
   validate or show in a list into a JSON blob. JSON columns are for genuinely free-form,
   third-party payloads.
4. **MUST** write every migration to run on the production database engine, and **MUST NOT**
   edit a migration after it has run anywhere shared. Fix forward with a new migration.
5. **MUST** use soft deletes only where a restore feature exists, and **MUST** account for
   them in unique indexes (partial index `WHERE deleted_at IS NULL`).
6. **MUST** keep seeders that build a realistic local dataset. Each record **MUST** have its
   own relations; **MUST NOT** point many records at one shared parent.
   *Why:* 14 local deals sharing one opportunity hid every "gone quiet" alert.

### 2.5 API responses

1. **MUST** return one response shape for the whole API, built with API Resources:
   - success: `{ "data": ... }`
   - error: `{ "message": "...", "errors": { "field": ["reason"] } }` (Laravel's default)
2. **MUST** use the correct status code: 200 / 201 / 204 for success, 404 for missing, 403 for
   forbidden, 422 for validation, 500 only for bugs.
3. **MUST NOT** catch an exception just to rethrow it (`catch (\Exception $e) { throw new
   \Exception($e->getMessage()); }`). It discards the type and the stack trace. Let the
   exception handler deal with it.
4. **MUST** paginate every list endpoint.

### 2.6 Background work

1. **MUST** run anything slower than about a second in a queued job: email, syncs, imports,
   bulk updates.
2. **MUST** register every scheduled task in `routes/console.php` with `withoutOverlapping()`,
   and document what it does in a comment beside it.
3. Sync jobs **MUST** be idempotent: running twice gives the same result as running once.

### 2.7 Configuration

1. **MUST NOT** call `env()` outside `config/*.php`. It returns `null` once config is cached.
2. **MUST NOT** run `php artisan config:cache` on a development machine. It makes PHPUnit
   ignore `phpunit.xml`.
   *Why:* tests ran against the real local database, and could have sent real email.
3. **MUST** default `MAIL_MAILER` to `log` locally. **MUST** keep live keys (payments, email
   provider) out of local `.env` files; use test or sandbox keys.

---

## 3. Front end: rules for all frameworks

### 3.1 Structure

1. **MUST** use TypeScript in strict mode (`"strict": true`). **MUST NOT** use `any` in new
   code; use `unknown` and narrow it.
2. **MUST** organise code by feature, with shared code in clearly named folders:
   ```
   src/
   ├── features/<feature>/   pages, components, state, api calls and tests for one feature
   ├── shared/components/    generic UI (buttons, tables, dialogs)
   ├── shared/lib/           pure helpers (dates, money, formatting)
   ├── api/                  the single HTTP client
   └── types/                types shared across features
   ```
3. **MUST** keep one HTTP client (one axios or `fetch` wrapper, or Angular `HttpClient` with
   interceptors). It owns the base URL, auth header, 401 handling and error parsing.
   **MUST NOT** call `fetch` or `axios` anywhere else.
4. **MUST** generate or hand-write a type for every API response, in one place per feature.

### 3.2 Components and logic

1. Components **MUST** be presentational where possible: data in through props or inputs,
   changes out through events or outputs.
2. **MUST** put business rules (health checks, date maths, status logic) in plain TypeScript
   functions in `shared/lib/` or the feature folder. **MUST NOT** put them inside a component.
   Plain functions can be unit tested without rendering anything.
3. **MUST** keep a component under about 400 lines. Past that, split it.
4. **MUST** keep server data in one state layer, never copied into local component state and
   edited there:
   - Vue: Pinia
   - React: TanStack Query for server data; Zustand or context for UI-only state
   - Angular: services with signals, or NgRx for large apps
5. **MUST NOT** read the current user, the date or `localStorage` at module load time. Read
   them inside functions, so tests and server rendering can control them.

### 3.3 Errors and feedback

1. **MUST** show the user every failed request through one shared notification helper, using
   the server's message when it has one.
2. **MUST NOT** swallow errors silently (`catch {}` returning an empty list). An empty list
   that is really a failure looks like missing data.
3. **MUST** keep a dialog or form open, with the user's input intact, when a save fails.

### 3.4 Naming

| Thing | Convention |
| --- | --- |
| Component files | `PascalCase` (`DealCard.vue`, `DealCard.tsx`, `deal-card.component.ts` in Angular) |
| Helpers, hooks, composables | `camelCase` (`formatMoney.ts`, `useDealHealth.ts`) |
| Tests | Next to the code: `__tests__/name.spec.ts` |
| Constants | `UPPER_SNAKE_CASE` |

Pick one convention per project, write it in `docs/code-structure.md`, and enforce it with the
linter.

---

## 4. Front end: framework-specific rules

### Vue 3

- **MUST** use `<script setup lang="ts">` and the Composition API; no Options API in new code.
- **MUST** use Pinia for shared state, one store per feature.
- Reusable logic **MUST** live in composables (`useXxx.ts`) that do not import stores at module
  level.
- **MUST** type props with `defineProps<{ ... }>()` and events with `defineEmits<{ ... }>()`.

### React

- **MUST** use function components and hooks only.
- **MUST** use TanStack Query for server data, never `useEffect` + `fetch` + `useState`.
- **MUST** pass the `react-hooks` ESLint rules with no disabled warnings.
- **MUST** use Vite (single-page app) or Next.js (when server rendering is needed). No Create
  React App.

### Angular

- **MUST** use standalone components and signals; no new NgModules.
- **MUST** use `HttpClient` with interceptors for auth and errors.
- **MUST** use `OnPush` change detection on every component.
- **MUST** unsubscribe through `takeUntilDestroyed()` or the `async` pipe; no manual
  `subscribe()` without teardown.

---

## 5. Tests

1. **MUST** have a test runner and one passing test in the first commit of each app: PHPUnit or
   Pest for Laravel; Vitest for Vue and React; Jest or Vitest for Angular.
2. **MUST** add a test with every bug fix that reproduces the bug.
3. **MUST** unit test every business rule: validation rules, status logic, date maths,
   permission checks.
4. **MUST** run backend tests against a disposable database: a dedicated test database of the
   same engine as production (Postgres in Docker or a CI service), refreshed per run. The base
   `TestCase` **MUST** refuse to run when the connection points at a non-test database.
5. **MUST** fake every external service in tests (`Http::fake()`, `Mail::fake()`,
   `Queue::fake()`). A test **MUST NOT** be able to send real email, charge a card or call a
   live API.
6. **MUST** keep rules that exist on both sides (thresholds, status lists) pinned by tests on
   both sides, or better, serve them from the API (see 2.3.3).

---

## 6. Quality gates

Every pull request **MUST** pass, in CI, before merge:

| Check | Laravel | Front end |
| --- | --- | --- |
| Format | Laravel Pint | Prettier |
| Lint | Larastan / PHPStan level 6+ | ESLint (+ framework plugin) |
| Types | (Larastan) | `tsc --noEmit` / `vue-tsc` / `ng build` |
| Tests | `php artisan test` | `npm test` |
| Build | `composer install --no-dev` | `npm run build` |

1. **MUST NOT** merge with a failing or skipped check.
2. **MUST NOT** add ignore comments (`@phpstan-ignore`, `eslint-disable`, `@ts-ignore`) without a
   reason on the same line.
3. **MUST** keep pull requests reviewable: one concern each, ideally under 400 changed lines.

---

## 7. Security

1. **MUST** authenticate the API with Sanctum (or Passport where OAuth is needed). Tokens
   **MUST** be revoked on logout.
2. **MUST** authorise every record access with a Policy or Gate, not only by hiding UI.
3. **MUST** apply rate limits to login, password reset and every public (unauthenticated)
   endpoint.
4. **MUST** verify the signature of every incoming webhook.
5. **MUST NOT** log tokens, passwords, or full request bodies of auth endpoints.
6. **MUST NOT** send secrets or third-party tokens to the browser.
7. **MUST** configure CORS with an explicit list of origins. Never `*` with credentials.

---

## 8. Git

1. **MUST** branch from the main branch with a descriptive name (`feature/deal-buyers-card`,
   `fix/contact-email-validation`).
2. **MUST** write commit messages that say what changed and why, in the imperative
   (`Allow saving a contact whose email is shared by an import`). **MUST NOT** use messages
   like `fixes`, `changes` or `feat: changes`.
3. **MUST NOT** push directly to the main branch.

---

## Checklist for a new project

- [ ] `api/`, `web/`, `docs/` folders; `.gitignore` covers build output, `vendor`,
      `node_modules`, `.env`, `bootstrap/cache/*.php`
- [ ] `.env.example` complete; `MAIL_MAILER=log`; sandbox keys only
- [ ] TypeScript strict mode on
- [ ] Single HTTP client with auth and error handling
- [ ] Response shape and API Resources set up
- [ ] PHPUnit/Pest and Vitest/Jest installed as dev dependencies, one passing test each
- [ ] Test database separate from the development database; base `TestCase` guard in place
- [ ] Pint, Larastan, ESLint, Prettier configured
- [ ] CI runs format, lint, types, tests and build on every pull request
- [ ] Seeders produce a realistic local dataset
- [ ] `docs/code-structure.md` written
