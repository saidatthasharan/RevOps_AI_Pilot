# RevPilot AI

An auditable revenue-operations demonstration that recovers synthetic stalled opportunities through human-approved simulated CRM actions.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server test` — run domain, HTTP and PostgreSQL integration tests
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/revpilot-ai/` — React interface, Clerk routes and query handling.
- `artifacts/api-server/src/revpilot/` — workflow, intelligence, persistence, seed and evaluations.
- `lib/db/src/schema/revpilot.ts` — tenant-scoped document-backed PostgreSQL tables.
- `README.md` — setup, safety boundaries, validation and limitations.
- `docs/supabase-rls-ready.sql` — unapplied reference schema and tenant policies.

## Architecture decisions

- The shared synthetic tenant is not customer isolation. Demo roles require an explicit signed Sales Rep or Sales Manager persona selection; Clerk authentication never grants demo approver membership or production authorization.
- A simulated follow-up does not reset customer inactivity; this avoids overstating recovery success.
- Domain documents use JSONB for prototype speed; relational tenant/idempotency constraints and a reviewed DAL guard persistence.

## Product

Command centre, lead/opportunity intelligence, recovery timelines, authenticated approvals, simulated execution and verification, searchable audit, executable evaluations and safe operating controls.

## User preferences

Senior Product Manager portfolio demonstration, not a CRM replacement. Synthetic data only; no real emails, live CRM writes, financial transactions or destructive actions. No existing Supabase connections. Gemini is optional, server-side only, through GEMINI_API_KEY. Never claim production readiness or compliance certification.

Design for a non-technical sales manager: calm, clear screens with minimal decorative imagery or icons, plain-English labels, readable tables and one restrained brand accent. Support light, dark and system appearance. Keep useful charts and status cues, explain each recommendation with its evidence and next step, and preserve workflows during visual changes.

## Gotchas

- Autonomous never bypasses human approval; Observe blocks protected execution.
- Do not treat heuristic confidence as permission or a probability of closing.
- Supabase reference policies are not active in the demo and require dedicated identity, least-privilege role and tenant-context configuration.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
