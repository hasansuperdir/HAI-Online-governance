# HAI Job Requests

Web app for HAI's job request and project process: originator, department / business unit head,
EMO, Finance, HAI, authorities. This folder is the backbone; each role's own pages come next, one at a time.

## Process (agreed 3 Dec 2026)

1. Anyone raises a request (draft, then submit).
2. Department / BU head evaluates: returns it, or accepts and completes the Job Request Form
   (scope, requirements, schedule, budget, benefit justification) and signs it to EMO.
3. EMO approves or returns to the head (head revises and resubmits, or rejects to the originator).
   Unbudgeted work also needs Finance approval after EMO.
4. HAI reviews: not feasible (returned), covered by an existing LPO / contract (closed), or feasible:
   the JRF becomes a project with its own code and name.
5. HAI runs RIBA stages; can ask EMO at any time (stage gate, estimate over budget).
6. HAI hands over; the head accepts only against the scope of work.

EMO can suspend, resume or cancel at any open step. Nothing is ever approved automatically:
every step creates a task with a due date and an email for the person responsible.

## Where the rules live

- `supabase/migrations/0001_backbone.sql`: tables, numbering (JRF-YYYY-NNN), the append-only event log,
  tasks, email outbox, and `jrf_transition()`, the only way a status changes.
- `supabase/migrations/0002_access_and_views.sql`: row level security, change order decision (EMO only),
  `jrf_overview` (with ETA from planned RIBA dates or HAI's manual date) and `my_tasks`.
- `src/lib/workflow.ts`: labels and buttons; the database still checks every move.

## Run

```
cp .env.example .env.local   # fill in the Supabase URL and publishable key
npm install
npm run dev
```

Users are created by the admin (Supabase dashboard > Authentication > Invite). Give roles in `user_roles`
and set department heads in `departments.head_id`.

## Not built yet

Role pages (head's JRF form with finance block, HAI project page with RIBA stages, authorities and change
orders, admin pages, delegation page), the email sender for the `notifications` outbox, procurement / contract
approval steps, file storage in Drive.

## Hosting

- Database: Supabase project `jghvyqxpghaeakrizupq` (migrations `supabase/migrations/0001` to `0003`, applied 2026-12-03).
- Web: Vercel project `hai-jrf`, root directory `jrf-app`, production branch `claude/project-thread-aorrss`.
- Environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key, not secret).
