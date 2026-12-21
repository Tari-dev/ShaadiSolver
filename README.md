# Shaadi Seating Solver

A wedding seating planner that seats 400 guests automatically, explains why each guest sits where they do, and repairs the plan with as few moves as possible when a family RSVPs late.

**Stack:** Next.js 16 (App Router, React 19) on AWS Amplify Gen 3, PostgreSQL 17, TanStack Query, react-hook-form + Zod, dnd-kit.

## Features

- Create events and tables with a capacity, a zone (`warm`, `neutral`, `draughty`) and a wheelchair-accessible flag.
- Add households and guests (age group, mobility needs) by form or CSV import, with a per-row error report.
- Add rules: `apart` (hard, the two uncles) and `together` (soft, must sit together).
- One-click **Solve** returns a plan, a score and a plain-language list of soft rules it could not satisfy.
- Drag-and-drop manual overrides with live rule checking; locked guests are never moved by the solver.
- **Late RSVP**: places a new or pending household while moving at most two unlocked households, and highlights who moved.
- Every screen handles loading, empty and error states.

Out of scope: payments, email invites, real-time collaboration, a free-form floor-plan editor.

## Quick start (fresh clone)

```bash
cp .env.example .env.local
docker compose up -d          # PostgreSQL 17 on localhost:5433
npm install
npm run db:migrate            # applies migrations/*.sql
npm run seed                  # 400-guest demo event, solved once
npm run dev                   # http://localhost:3000
```

If Docker is not available, point `DATABASE_URL` (or `PGHOST`/`PGPORT`/`PGUSER`/`PGDATABASE`) at any PostgreSQL 14+ database instead, then run `npm run db:migrate` and `npm run seed`.

The seed is deterministic: it creates the event `Ayesha & Hamza — Winter Shaadi` with 400 guests, 100 households, 36 tables, apart/together rules, two pending households and one declined household, and solves it with score 32.5 (39 remaining soft violations, all active guests seated).

Other commands:

| Command | Purpose |
|---|---|
| `npm run dev` | Next.js dev server (API routes + UI) |
| `npm run build` / `npm run start` | Production build / server |
| `npm run db:migrate` | Apply pending `migrations/*.sql` files (tracked in `schema_migrations`) |
| `npm run seed` | Rebuild and solve the demo event |
| `npm test` | Solver unit tests and API tests (`node --test`) |

## Environment variables

| Variable | When it is used |
|---|---|
| `DATABASE_URL` | Local development, tests or any plain PostgreSQL. |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | Alternative to `DATABASE_URL` (defaults to a local socket when only `PGDATABASE` is set). |
| `AMPLIFY_BACKEND_BRANCH_ARN` / `AMPLIFY_BACKEND_URL` | Set automatically by AWS Amplify Gen 3 deployments and by `aws amplifygen3 local run`. When present, the app gets short-lived Postgres credentials from `@aws-amplifygen3/db-js` instead of `DATABASE_URL`. |

## Architecture

```
src/
├── app/
│   ├── api/                    # Next.js route handlers (thin: validate -> service -> JSON)
│   │   ├── events/route.js
│   │   ├── events/[id]/route.js
│   │   ├── events/[id]/tables/route.js
│   │   ├── events/[id]/guests/route.js
│   │   ├── events/[id]/guests/import/route.js
│   │   ├── events/[id]/rules/route.js
│   │   ├── events/[id]/rules/[ruleId]/route.js
│   │   ├── events/[id]/solve/route.js
│   │   ├── events/[id]/rsvp/route.js
│   │   ├── events/[id]/plan/route.js
│   │   ├── tables/[id]/route.js
│   │   ├── guests/[id]/route.js
│   │   ├── guests/[id]/seat/route.js
│   │   └── health/route.js
│   ├── events/[eventId]/      # layout + setup / guests / board pages
│   ├── layout.jsx, page.jsx, providers.jsx, not-found.jsx, globals.css
├── components/                 # TableCard, GuestChip, RuleForm, ScoreBadge, RsvpForm, ...
├── views/                      # EventList, EventSetup, Guests, SeatingBoard
├── hooks/                      # useEvent, usePlan
├── api/                        # axios instance + one module per resource
├── lib/
│   ├── db.js                   # pg Pool (Amplify connector or DATABASE_URL/PG*)
│   ├── dtos.js                 # snake_case rows -> API camelCase DTOs
│   ├── errors.js, http.js      # ApiError, route wrapper, JSON parsing, validation helper
│   ├── validation.js           # Zod schemas (server)
│   ├── schemas.js              # matching Zod schemas for browser forms
│   ├── problemService.js       # load event data -> pure solver problem
│   ├── services/               # event, table, guest, rule, import, plan services
│   └── solver/                 # constraints.js, score.js, greedy.js, improve.js, repair.js, index.js
migrations/                     # SQL schema migrations (applied by Amplify or npm run db:migrate)
scripts/                        # migrate.mjs, seed.mjs, loadEnv.mjs
tests/                          # solver.test.mjs, api.test.mjs (node:test)
amplify.jsonc                   # AWS Amplify Gen 3 app config (Next.js adapter + managed Postgres)
```

Request flow: route handler -> Zod validation (`lib/http.js`, `lib/validation.js`) -> service (`lib/services/*`) -> PostgreSQL (`lib/db.js`) or pure solver (`lib/solver/*`). The solver has no database or HTTP imports, so it is unit-tested in isolation. `scripts/migrate.mjs` applies migrations in filename order and records them in `schema_migrations`.

### Database schema

Six tables, all scoped by `event_id` with `on delete cascade`:

| Table | Key columns | Notes |
|---|---|---|
| `events` | `id uuid`, `name`, `date` | Root of everything else |
| `tables` | `event_id`, `name`, `capacity`, `zone`, `accessible`, `position_x`, `position_y` | Unique `(event_id, name)` |
| `households` | `event_id`, `name`, `rsvp_status`, `rsvp_at` | Unique `(event_id, name)`; solver keeps a household together |
| `guests` | `event_id`, `household_id`, `name`, `age_group`, `needs text[]`, `seat_units`, `table_id`, `locked` | `seat_units` is 1, or 2 for a wheelchair user, enforced by a check constraint; index on `(event_id, table_id)` |
| `rules` | `event_id`, `type`, `guest_ids uuid[]` | `apart` is hard, `together` is soft; at least two guests |
| `plans` | `event_id`, `assignments jsonb`, `score`, `violations jsonb`, `trigger_type`, `seed`, `created_at` | Snapshot written by each Solve / late RSVP |

Table occupancy is the sum of `seat_units`, not a head count, so wheelchair space falls out of the capacity check. RLS is enabled on all six tables with no grants or policies: only server code connects (through the Amplify backend's admin role), so the browser never talks to Postgres directly.

### API routes

All endpoints return JSON. Errors always have the shape `{ "error": { "code", "message", "details" } }`.

| Method and path | Purpose |
|---|---|
| `POST /api/events`, `GET /api/events`, `GET /api/events/:id` | Create, list and read events |
| `POST, GET /api/events/:id/tables`; `PATCH, DELETE /api/tables/:id` | Manage tables |
| `POST, GET /api/events/:id/guests`; `PATCH, DELETE /api/guests/:id` | Manage guests |
| `POST /api/events/:id/guests/import` | CSV import (`text/csv` body or `{ "csv": "..." }`) with per-row errors |
| `POST, GET, DELETE /api/events/:id/rules[/:ruleId]` | Manage rules |
| `POST /api/events/:id/solve` | Run the solver, save a Plan snapshot, return plan, score and violations |
| `PATCH /api/guests/:id/seat` | Manual move; returns soft rules the move breaks, rejects hard violations with 422 |
| `POST /api/events/:id/rsvp` | Confirm a pending household (`householdId`) or add a new late household; returns moved guests |
| `GET /api/events/:id/plan` | Current plan, score and violations computed from live seats |
| `GET /api/health` | Health check |

Validation: a Zod schema per route (plus UUID ids). Beyond shape checks: a rule only references guests of the same event, capacity is at least 1, tags are unique per event, and an `apart` rule cannot conflict with a `together` rule on the same pair. Zod errors map to 400, PostgreSQL unique violations to 409, invalid UUIDs to 400, wrong-typed enum/check violations to 400, and anything unknown to 500 with no stack trace in production. Infeasible solve input returns **422** with a reason (for example total seat units exceed total capacity, or a wheelchair guest has no accessible table) and never writes a plan.

## Solver

The solver minimises a penalty score subject to hard constraints; soft constraints add penalty.

**Hard constraints** - never violated: seat units per table <= capacity; guests in an `apart` rule never share a table (unless already seated there by a manual override, in which case moves out are encouraged); wheelchair users only at accessible tables; locked guests stay where they are; a guest created from a `pending`/`declined` household is not seated until confirmed.

**Soft penalties:**

| Condition | Penalty |
|---|---|
| Senior at a draughty table | 10 per guest |
| Senior not at a warm table | 3 per guest |
| Child not at a warm table | 2 per guest |
| Household split across tables | 8 per extra table |
| `together` rule broken | 6 per rule |
| Adult in a warm seat while a senior or child is not | 4 per guest |
| Table fill imbalance | 1 per seat of deviation from average |

**Initial solve:** group guests into household units; order by difficulty (wheelchair users, guests in apart rules, seniors, then larger households); greedy placement on the feasible table with the lowest added penalty (split a household only if no table fits it whole); seeded hill climbing proposes moving a unit to another table or swapping two units, rejecting hard violations and keeping only penalty-reducing moves. The RNG is seeded, delta scoring recalculates only affected tables, and the same seed gives the same plan. Remaining soft violations carry plain-language messages.

**Late RSVP repair:** first try direct placement on the cheapest feasible table; if added penalty is under the threshold, stop with zero moves. Otherwise search up to two unlocked units to relocate so the household fits (cost = penalty + 5 per moved unit, preferring fewer moves). If nothing is feasible, return 422 with a suggestion (for example add a table) and never reshuffle the room. The response lists `movedGuests` and `relocatedHouseholds` so the UI can highlight them.

## AWS Amplify deployment

`amplify.jsonc` is an AWS Amplify Gen 3 app configuration:

- `deploy.install`: `npm ci`
- `deploy.build`: `npx @aws-amplifygen3/adapter-nextjs`
- `deploy.output_directory`: `.amplify`
- `backend`: active, which provisions the managed PostgreSQL database (PostgreSQL 17) from `migrations/*.sql` on deploy.

Workflow (requires the AWS CLI with the Amplify Gen 3 plugin, per the Amplify Gen 3 docs; run `aws amplifygen3 deploy --help` for environment flags):

```bash
# Local Amplify stack (Docker): starts Postgres, applies migrations and runs Next.js dev
aws amplifygen3 local run                     # app at http://localhost:3000

# Deploy to your AWS account (builds with the Next.js adapter, uploads .amplify, applies migrations)
aws amplifygen3 deploy
```

Inside an Amplify deployment `AMPLIFY_BACKEND_BRANCH_ARN` is set; `src/lib/db.js` calls `createDatabaseConnector().pgConfig()` from `@aws-amplifygen3/db-js` to get short-lived IAM credentials for the managed Postgres database. Under `aws amplifygen3 local run`, `AMPLIFY_BACKEND_URL` points at the local stack. No database passwords or `.env` files are baked into the build. `src/app/api/health/route.js` is available for uptime checks.

If you deploy the Next.js build to a non-Amplify host instead, any PostgreSQL 14+ database works with `DATABASE_URL`; run `npm run db:migrate` once against it.

## Testing

```bash
npm test
```

- `tests/solver.test.mjs` (25 tests): constraint checker (capacity, apart, accessible table, locked guests); seat units for wheelchair users; apart rule across households; exactly-full table; delta score equals full recompute after random moves; same seed gives same plan; 400-guest solve under 2 seconds with no hard violations; repair fewest-moves and locked-guest behavior; infeasible input reasons.
- `tests/api.test.mjs` (22 tests): each test file creates a temporary PostgreSQL database, applies `migrations/*.sql`, calls the Next.js route handlers directly, and drops the database afterwards (no external MongoDB or server port needed). Covers happy path, validation error shape, 404/409/422 cases, CSV import errors, manual overrides and locking, table capacity/accessibility guards, and late-RSVP placement (direct, pending confirmation, at most two relocated units, infeasible RSVP leaves seats untouched).

Current result: **47 passing, 0 failing**. `npm run build` passes.

Manual browser checks: drag a guest into a rule violation; add a late RSVP to a nearly full room; import a CSV with a bad row; confirm moved guests are highlighted after an RSVP.

## Bug log

| Symptom | Cause | Fix |
|---|---|---|
| `SyntaxError: Unexpected token '...'` when importing the solver | `src/lib/solver/index.js` used object-spread syntax inside an `export { ... }` list while porting CommonJS to ESM | Replaced with explicit `export { ... }` plus `export * from './constraints.js'` / `'./score.js'` |
| `DELETE /api/guests/:id` returned 400 when the guest belonged to a rule | `rules.guest_ids` has a `cardinality >= 2` check; updating the array first left a one-guest rule and tripped the constraint | Delete rules that contain the guest and have exactly two guests first, then `array_remove` from rules with three or more |
| Demo seed score changed between runs (28.11 vs 32.5 vs 35.72) | In a single PostgreSQL transaction `now()` is identical for every row, so ordering fell back to random UUIDs (and solver tie-breaks depend on ids) | Seed inserts explicit increasing `created_at` values and deterministic UUIDs |
| Table-capacity test got `INACCESSIBLE_TABLE` instead of `CAPACITY_EXCEEDED` | Test table was created non-accessible while a wheelchair guest was being seated; the hard accessibility check correctly runs first | Made the fixture table accessible so the capacity check is exercised |
| Migrated routes failed with `Cannot find module .../lib/http.js` | Relative import depth inside `src/app/api/**/route.js` was off by one directory | Corrected relative paths to `src/lib` for each route depth |

## Demo script

1. `npm run seed` and open the printed event URL (or pick `Ayesha & Hamza — Winter Shaadi` from the list).
2. **Seating board**: see one card per table, coloured by zone, seat units used vs capacity, the score badge and the plain-language list of remaining soft violations.
3. **Setup**: add a warm table or an `apart` rule, then Solve. Violations explain remaining `together` wishes.
4. **Guests**: add a new household by form or CSV (try `household,name,ageGroup,needs,rsvpStatus` with a deliberately bad `ageGroup` row to see the row-level error report).
5. **Board**: drag a guest to another table to see optimistic update and rollback with a toast if a hard rule rejects it; lock a seated guest and re-solve to confirm they stay put.
6. **Late RSVP**: open the RSVP form, either confirm one of the seeded pending households or add a new one; the response highlights moved guests and relocated households for a few seconds. In the seeded room a 5-person newcomer is placed by relocating at most two unlocked households.
