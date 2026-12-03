# RevPilot AI: build status

Live status for the application completion mandate
(`docs/operations/CLAUDE_APPLICATION_COMPLETION_MANDATE.md`).

- **Branch:** `claude/application-completion` (single source of truth for the app)
- **Last updated:** 2026-12-03
- **Environment:** UAT/local only. Nothing has been deployed, published on Replit, or provisioned on AWS. No DNS changes. No real customer data.
- **Status vocabulary:** "done" means built and verified by the evidence listed. Nothing here is production-ready.

## Active milestone

**M1: import and preserve the Replit application.** Done. See evidence below.

**Next: M2, repair CI.** Add an application CI workflow (frozen install, codegen drift check, typecheck, API tests against a Postgres service with placeholder Clerk test keys, web and API builds), and bring over the infra CI fix from `fix/infra-validation-ci` (commit `1cd2f6d`).

## Milestones

| # | Milestone | State |
|---|---|---|
| M1 | Import and preserve the Replit application | Done (`aa41a2b`) |
| M2 | Repair shared CI | Next |
| M3 | Identity, RBAC, tenant isolation, PostgreSQL RLS, migrations | Not started |
| M4 | Employee-facing application redesign | Not started |
| M5 | Isolated UAT sandbox and Synthetic Data Studio | Not started |
| M6 | Large relational synthetic datasets | Not started |
| M7 | Multi-source RAG: ingestion, retrieval, citations, evaluation | Not started |
| M8 | Ticket and project/task intake: Jira Service Management, ClickUp | Not started |
| M9 | Developer Console, audit, workflow execution, diagnostics | Not started |
| M10 | Full UAT and security acceptance suite | Not started |

## M1 evidence

Source: Replit project `93549741-0a39-4355-98f4-4b55088e922e` ("Intelligent-Revenue-Operations-System").

1. Files were first copied one at a time from Replit (commits `3461de9` → `0c236c8`).
2. The owner then exported the full workspace from the Replit Shell (`revpilot-source.tar.gz`, 406 entries, 324 KB). It was unpacked into an isolated scratch directory, scanned for secrets (none found, no `.env` files), and compared file by file with the repository. Every missing or different file was added in `aa41a2b`.

Deliberate differences from the Replit workspace:

| Item | Decision | Reason |
|---|---|---|
| `README.md` | Repository README kept; Replit README stored at `docs/app/README.md` (byte-identical) | The repo root README describes the infra package |
| `.gitignore` | Repository version kept | It is a superset: it adds Terraform state, `.env*` and other secret patterns |
| `.config/` | Not imported | Replit browser and editor cache, not source |
| `node_modules`, `dist`, `.git`, `.env*` | Excluded at export | Build output, history and secrets never go in Git |

Verification run on `aa41a2b` (local container, Node 22, pnpm 10.28.0, PostgreSQL 16):

| Check | Command | Result |
|---|---|---|
| Install | `pnpm install --frozen-lockfile` | Pass (uses Replit's own lockfile) |
| Codegen reproducible | `pnpm --filter @workspace/api-spec run codegen` | Pass: output byte-identical to Replit's generated files |
| Typecheck | `pnpm run typecheck` (libs, api-server, revpilot-ai, mockup-sandbox, scripts) | Pass |
| API tests | `npx tsx --test src/revpilot/*.test.ts` in `artifacts/api-server` | 109 / 109 pass |
| Web build | `pnpm --filter @workspace/revpilot-ai run build` | Pass (warning: one 1.1 MB JS chunk) |
| API build | `pnpm --filter @workspace/api-server run build` | Pass |

API tests use format-valid **placeholder** Clerk keys (`pk_test_<base64 of example.clerk.accounts.dev$>`, `sk_test_placeholder_not_a_real_key`). They are not real credentials and the tests make no calls to Clerk.

## Failing or not-yet-run tests

| Test | State | Why |
|---|---|---|
| Playwright e2e (`artifacts/revpilot-ai/e2e`) | Not run | Needs a real Clerk **test** instance (publishable + secret key) |
| Shared CI on GitHub | Failing before M2 | Fix planned in M2 |

## External dependencies and credentials needed

None of these have been requested or used. Where they are missing, the app must use clearly labelled simulators, never presented as live.

| Variable | Used for | Needed by |
|---|---|---|
| `DATABASE_URL` | PostgreSQL | All (local Postgres used for tests) |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Sign-in | Real sign-in and e2e tests |
| `SESSION_SECRET` | Session signing | Runtime |
| `GEMINI_API_KEY` | AI features | Live AI calls (simulated otherwise) |
| `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`, `JIRA_REDIRECT_URI`, `JIRA_OAUTH_STATE_SECRET`, `JIRA_TOKEN_ENCRYPTION_KEY` | Jira OAuth connector | Live Jira (sandbox) |
| ClickUp sandbox token | ClickUp connector | M8 live mode |
| pgvector extension | Vector search | M7 (not installed locally) |

## Owner actions

- **Keep Replit Agent stopped.** When the snapshot was taken, Replit Agent was still busy on "Operate webhook subscriptions and deliveries" with 4 queued tasks. This branch is now the single engineering owner. Any further edits made in Replit will **not** be in this repository and may conflict.
- Do not publish the Replit app.

## Known gaps carried from Replit

- `docs/supabase-rls-*.sql` are drafts written in Replit; they have not been applied or tested here. RLS is part of M3.
- `artifacts/mockup-sandbox` is Replit's design canvas package. It typechecks but is not part of the product.
