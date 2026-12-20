# Shaadi Seating Solver

A MERN-stack wedding seating planner that seats hundreds of guests automatically, explains every compromise in plain language, lets planners override seats by drag and drop, and repairs the plan with as few moves as possible when a family RSVPs late.

Hard constraints (capacity in seat units, apart rules, accessible tables, locked guests) are never broken. Soft preferences (warm zones, keeping households together, together rules, table balance) are minimised and each remaining penalty is listed with a reason.

## Features

- Create events with tables: capacity, zone (`warm`, `neutral`, `draughty`) and an accessible flag.
- Add households and guests (child/adult/senior, wheelchair/mobility needs) by form or CSV import with a per-row error report.
- Add `apart` (hard) and `together` (soft) rules between guests.
- One-click **Solve** returns a plan, a penalty score, and a list of soft rules it could not satisfy.
- Drag-and-drop manual overrides with live rule checking; rejected hard violations roll back with a toast. Locked guests stay put during solves.
- **Late RSVP**: places a new or pending household with the fewest possible moves and highlights who moved.
- Deterministic solving with a seed (same seed + same data = same plan).

Out of scope: payments, email invites, real-time collaboration, and a free-form floor-plan editor.

## Tech stack

- **Server**: Node.js, Express, Mongoose, Zod, csv-parse. Solver is pure JavaScript with no DB or HTTP imports.
- **Client**: React + Vite, React Router, TanStack Query, react-hook-form + Zod, dnd-kit, axios, lucide-react.
- **Database**: MongoDB.
- **Tests**: Jest (solver unit tests), Supertest + mongodb-memory-server (API integration tests).

## Quick start

Prerequisites: Node 20+, npm, and MongoDB 7/8 (local, Docker, or Atlas).

```bash
# 1. Optional config - defaults match the Docker Mongo below
cp server/.env.example server/.env

# 2. Start MongoDB (skip if you already have one running)
docker compose up -d

# 3. Install dependencies and seed the demo event
npm run setup

# 4. Start API (:5000) and client (:5173) together
npm run dev
```

Open <http://localhost:5173>. The seed creates one event, **Ayesha & Hamza — Winter Shaadi**, with 400 invited guests (~100 households), 36 tables, 4 rules, two pending households and one declined household, and solves it once. The seed prints the direct board URL and is safe to rerun: it replaces only the demo event.

If MongoDB is elsewhere, set `MONGODB_URI` in `server/.env` before seeding. The client dev server proxies `/api` to `http://localhost:5000`.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | Install workspace dependencies and seed the demo event |
| `npm run dev` | Run Express API and Vite dev server concurrently |
| `npm run seed` | Recreate and solve the demo event |
| `npm test` | Run solver unit tests and API integration tests |
| `npm run build` | Production build of the React client |
| `npm start` | Run the API server only |

## Architecture

Each request flows **route → validation (Zod) → controller → service → model or solver**. Controllers stay thin; business logic lives in services. The solver is a set of pure functions over plain problem objects, so it can be unit-tested in isolation. `app.js` is split from `server.js` so tests can import the Express app without opening a port.

```
seating-solver/
├── server/
│   ├── src/
│   │   ├── config/        env vars, Mongo connection
│   │   ├── models/        Event, Table, Household, Guest, Rule, Plan
│   │   ├── routes/        one file per resource + index
│   │   ├── controllers/   thin request/response handlers
│   │   ├── services/      business logic (planService, importService, ...)
│   │   ├── solver/        constraints.js, score.js, greedy.js, improve.js, repair.js, index.js
│   │   ├── middleware/    validate.js, errorHandler.js, notFound.js
│   │   ├── validation/    Zod schemas per route
│   │   ├── utils/         ApiError.js, asyncHandler.js
│   │   ├── seed.js        demo data generator
│   │   └── app.js, server.js
│   └── tests/             solver.test.js, api.test.js, helpers.js
└── client/
    └── src/
        ├── api/           axios instance + one module per resource
        ├── components/    TableCard, GuestChip, RuleForm, ScoreBadge, RsvpForm, UnseatedTray, ...
        ├── pages/         EventList, EventSetup, Guests, SeatingBoard
        ├── hooks/         useEvent, usePlan (TanStack Query wrappers)
        ├── lib/           client-side Zod schemas, formatting, plan helpers
        ├── styles.css
        └── App.jsx, main.jsx
```

### Data model

Six collections, all scoped by `eventId`. The current seat lives on the guest (`tableId`), and a `Plan` is a saved snapshot written by each solve or RSVP for history and comparison.

| Collection | Key fields | Notes |
| --- | --- | --- |
| `Event` | `name`, `date` | Root of everything else |
| `Table` | `eventId`, `name`, `capacity`, `zone`, `accessible`, `position {x, y}` | Unique index on `(eventId, name)` |
| `Household` | `eventId`, `name`, `rsvpStatus` (`pending`/`confirmed`/`declined`), `rsvpAt` | Solver keeps confirmed households together when possible |
| `Guest` | `eventId`, `householdId`, `name`, `ageGroup`, `needs[]`, `seatUnits`, `tableId`, `locked` | `seatUnits` is derived from needs: 2 for a wheelchair user, else 1; index on `(eventId, tableId)` |
| `Rule` | `eventId`, `type` (`apart`/`together`), `guestIds[]` | Apart rules are hard; together rules are soft |
| `Plan` | `eventId`, `assignments[{guestId, tableId}]`, `score`, `violations[]`, `trigger`, `seed`, `createdAt` | Snapshot written by each solve and late-RSVP repair |

Table occupancy is the sum of `seatUnits`, never a head count. That single decision makes wheelchair space fall out of every capacity check. Pending and declined households are excluded from the active problem until they are confirmed.

## API

Base path: `/api`.

| Method and path | Purpose |
| --- | --- |
| `POST /api/events`, `GET /api/events`, `GET /api/events/:id` | Create, list and read events |
| `POST, GET /api/events/:id/tables`; `PATCH, DELETE /api/tables/:id` | Manage tables |
| `POST, GET /api/events/:id/guests`; `PATCH, DELETE /api/guests/:id` | Manage guests/households via the guest form |
| `POST /api/events/:id/guests/import` | CSV import with per-row error report |
| `POST, GET /api/events/:id/rules`; `DELETE /api/events/:id/rules/:ruleId` | Manage rules |
| `POST /api/events/:id/solve` | Run solver, save a `Plan`, return score and violations |
| `PATCH /api/guests/:id/seat` | Manual move; returns the plan and any soft rules the move breaks |
| `POST /api/events/:id/rsvp` | Late RSVP: confirm a pending household or add a new one, return moved guests |
| `GET /api/events/:id/plan` | Current live plan, score, stats, pending households and violations |

**Validation.** A Zod schema per route runs in the `validate` middleware and attaches parsed data to `req.validated`. Beyond shape checks: ObjectIds must be well-formed, rule guests must belong to the same event, capacity is at least 1, duplicate rules are rejected, and an apart rule cannot conflict with a together rule on the same pair.

**Errors.** One `ApiError(status, code, message, details)` class and one central handler. Every error uses the same shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request data.", "details": [] } }
```

Zod errors map to `400`, Mongo duplicate keys (`11000`) to `409`, `CastError` to `400`, and unknown errors to `500` without a stack trace. Infeasible seating input returns `422` with a reason - for example total seat units exceed capacity, no accessible table exists for a wheelchair user, or a locked guest cannot stay without breaking a hard rule. A silently invalid plan is never returned.

**CSV format.** Header (case-insensitive): `household,name,ageGroup,needs,rsvpStatus`. `needs` is optional and accepts `wheelchair` or `mobility`, separated by `;` or `|`. `rsvpStatus` defaults to `confirmed`. Valid rows import; bad rows come back with a line number and reason.

```csv
household,name,ageGroup,needs,rsvpStatus
The New Khan Family,Ali Khan,adult,,confirmed
The New Khan Family,Sara Khan,child,,confirmed
The New Khan Family,Ahmed Khan,senior,wheelchair,confirmed
```

## Solver

The solver minimises an additive penalty score subject to hard constraints.

**Hard constraints** (a move breaking any of these is never allowed):

- Seat units at a table never exceed its capacity.
- Guests in an `apart` rule never share a table.
- Wheelchair users sit only at accessible tables.
- Locked guests stay where they are.
- Only guests from confirmed households are seated.

**Soft constraints** (`server/src/solver/score.js`):

| Condition | Penalty |
| --- | --- |
| Senior at a draughty table | 10 per guest |
| Senior not at a warm table | 3 per guest |
| Child not at a warm table | 2 per guest |
| Household split across tables | 8 per extra table |
| Together rule broken | 6 per rule |
| Adult in a warm seat while a senior or child is not warm | 4 per guest |
| Table fill imbalance | 1 per seat of deviation from the average |

**Initial solve** (`solve(problem, { seed, maxIterations })`):

1. Normalise guests into household units; confirmed households only.
2. Pin locked guests first; fail with a reason if a locked seat breaks a hard constraint.
3. Order units by difficulty: wheelchair users, guests in apart rules, households with seniors, then larger households.
4. Greedy placement picks the feasible table with the lowest added penalty. Score-neutral ties prefer warm tables for seniors/children and non-warm tables for adults, so warm seats go to those who need them most. A household is split only when no single table fits it whole.
5. Local search (seeded hill climbing) proposes moving a household or swapping two households, rejects hard violations, and accepts only strict score improvements. `deltaScore` updates only affected tables/households/rules; the tests verify it equals a full recompute across random move sequences.
6. Return assignments, total score, and a plain-language reason for each remaining soft violation.

The same seed and input always produce the same plan. A 400-guest benchmark solves in ~80-90 ms in unit tests; seeding the full demo event including DB writes and snapshot takes ~0.4 s.

**Late RSVP repair** (`server/src/solver/repair.js`):

1. Try direct placement of the household on the cheapest feasible table. If the added penalty is below the threshold, stop with zero moves.
2. Otherwise search one or two unlocked households to relocate so the newcomer fits. Cost = added penalty + 5 per moved unit, so fewer moves win ties.
3. If nothing is feasible, return `422` with a reason and suggestion and persist nothing. The whole room is never reshuffled.
4. Return placed guests and moved guests (with from/to tables) so the UI can highlight them for a few seconds.

## Testing

```bash
npm test
```

- **Solver unit tests** (`server/tests/solver.test.js`, 25 tests): hard-constraint checks (capacity, apart, accessible tables, locks), edge cases (wheelchair = 2 seat units, apart across households, exactly full table, split household, locked guest infeasible), delta score equals full recompute over many random moves, seed determinism, local search never worsens greedy, plain-language violations, infeasibility reasons, 400-guest benchmark under two seconds, and repair tests for zero-move placement, single relocation, locked guests, and wheelchair accessibility.
- **API integration tests** (`server/tests/api.test.js`, 21 tests): event/table/guest/rule CRUD, validation errors in the standard shape, duplicate table `409`, duplicate/conflicting rules, CSV import happy path and per-row/column errors, infeasible solve `422`, solve + plan read, manual seat move hard rejection vs soft warning, lock behaviour, and late RSVP placement with moved guests.

Current status: **46 tests passing** across both suites; `npm run build` succeeds for the client.

## Demo walkthrough

1. Run `npm run setup && npm run dev`, open the seeded event's **Board**. The plan is already solved: stat tiles, score badge, table cards coloured by zone, and the "Why this plan scores …" list explain the three unmet together rules and table-balance deviations.
2. Click **Late RSVP**, choose the existing pending household, and submit. The summary banner lists exactly who was placed and who moved (highlighted in the UI); cost prefers at most two relocated units. Alternatively add a brand-new household.
3. Drag an unlocked guest onto a table that would exceed capacity or break an apart rule: the move is rejected, the board rolls back, and a toast explains why. Soft breaks are accepted and reported as warnings.
4. Lock a seated guest, then click **Solve again**: locked guests keep their seats. Changing the seed can give a different equally valid plan.
5. In **Setup**, add a table or rule (try an apart rule between two guests and a conflicting together rule - the second is rejected with `409`). In **Guests**, expand CSV import, paste a CSV with one bad row, and check the per-row report.

## Bug log

| Symptom | Cause | Fix |
| --- | --- | --- |
| Late-RSVP relocation scored proposals incorrectly / crashed when evaluating moves | `repair.js` called `deltaScore` without the problem snapshot, so table/guest lookups inside delta scoring were undefined | Pass the normalised problem into every `deltaScore` call; covered by repair unit tests |
| CSV rows with extra or missing columns were silently truncated/padded and imported as malformed guests | Parser configured with relaxed column counts hid the mismatch per row | Inspect each row's column-count error against the header and report it with a line number; rows are skipped instead of imported |
| Identical rules listed in a different guest order were not detected, while valid rules with the same guest set could trip a duplicate-key error | Relied on a unique index over the `guestIds` array, where order matters | Compare guest-id sets explicitly in `ruleService` (returning `409 DUPLICATE_RULE` or `RULE_CONFLICT`) and removed the index from the `Rule` model |
