# RevPilot AI — root workspace map

This file is the top-level guide to the canonical monorepo. See docs/REPOSITORY_GOVERNANCE.md for full ownership and security policy.

## Current folders
- `bootstrap/`, `modules/`, `envs/`, `examples/`, `scripts/`, `reports/`: AWS infrastructure package (to be moved under `infra/terraform/` on the consolidation branch).
- `docs/`: documentation; organize by architecture, security, product, operations, integrations and dated audits.
- `apps/web/`: future canonical location for the existing React/Vite web app when imported from Replit.
- `services/api/`: future canonical location for the existing Express API when imported from Replit.
- `apps/mobile/`, `apps/marketing-site/`, `services/worker/`, `packages/*`: reserved for future applications and shared packages; do not add empty placeholder apps.

## Current truth
As of 2026-12-03, this repository contains the AWS infrastructure package and governance documents. The RevPilot application itself has not yet been imported from Replit. Do not mistake this infrastructure-only state for a complete product monorepo.

## Branching
- `main`: integration branch, protected by reviewed PRs.
- `infra/aws-foundation`: AWS foundation consolidation branch.
- `feature/*`, `fix/*`, `release/*`: future application development.
