# RevPilot AI — single-repository structure proposal

The intent is one canonical repository for the complete RevPilot product family, not a collection of unrelated repositories. Keep separate deployable workspaces and shared contracts in one monorepo.

## Target layout

```text
RevOps_AI_Pilot/
├── apps/
│   ├── web/                    # Current React/Vite browser app (import from Replit)
│   ├── mobile/                 # Future native/mobile app; not yet implemented
│   └── marketing-site/         # Future public website; not yet implemented
├── services/
│   ├── api/                    # Current Express API (import from Replit)
│   └── worker/                 # Future durable background workers
├── packages/
│   ├── contracts/              # OpenAPI, Zod schemas, generated clients
│   ├── ui/                     # Shared accessible design system
│   ├── auth/                   # Provider adapters and policy contracts
│   ├── integrations/           # Jira, ClickUp, CRM, ERP connector adapters
│   └── agent-runtime/          # Policy-controlled agents/orchestration
├── infra/
│   ├── terraform/              # AWS modules, staging, production, bootstrap
│   └── cloudflare/             # DNS/WAF/cache/origin operational config
├── docs/
│   ├── architecture/
│   ├── security/
│   ├── product/
│   ├── operations/
│   ├── integrations/
│   └── audits/
├── tests/
│   ├── contracts/
│   ├── integration/
│   └── e2e/
├── .github/workflows/          # CI, security scan, release/deploy gates
├── pnpm-workspace.yaml
├── package.json
├── README.md
└── REPOSITORY_MAP.md
```

## Consolidation rules
1. Preserve the current AWS foundation source and its history; move it to `infra/terraform/` in a dedicated PR/branch.
2. Import the actual Replit app source only after a controlled export/push. Do not create fake/placeholder app folders.
3. Keep `main` as integration branch. Use short-lived branches named `feature/*`, `fix/*`, `infra/*`, `release/*`.
4. Do not create permanent branches named `mobile`, `website` or `auth`; applications and capabilities belong in folders/workspaces. Branches represent changes.
5. Use a monorepo workspace tool (pnpm workspaces, consistent with current RevPilot app) and a root task runner only after inspecting the current package manifests.
6. Keep web and mobile authentication on one identity and authorization foundation. Native/mobile clients use OIDC authorization code + PKCE, no embedded client secrets. API derives tenant and role from server-validated identity.
7. Shared contracts must be the source of truth for web, mobile, API and external clients. Generate typed clients from OpenAPI; do not fork API definitions per client.
8. Maintain environment separation, secret management and the existing deployment gates. Never commit live `terraform.tfvars`, state, plan files, private certificates or credentials.
9. Do not claim future apps, integrations, worker, MCP or RAG are implemented just because directories or interfaces exist.
10. Every move is reviewed through a PR with a path/ownership map and CI evidence.

## Current repo state
This is a target layout. As of 2026-12-03 the repository contains the AWS Terraform foundation, not the actual RevPilot application source. The structure must be adopted incrementally, not by replacing working code with empty folders.
