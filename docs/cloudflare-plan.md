# Cloudflare plan

Status: **plan only. No DNS or Cloudflare setting has been changed.**
Plan features and prices were checked by web search on 2026-12-03 (the Cloudflare plans page and third-party comparisons; cloudflare.com itself couldn't be fetched from the build environment). **Lines marked (verify) must still be confirmed at https://www.cloudflare.com/plans/ before purchase.**

## Free vs Pro: what matters for RevPilot

| Capability | Free | Pro ($20/mo billed annually = $240/yr, or $25 billed monthly) |
|---|---|---|
| DNS, proxy (orange cloud), Universal SSL, DDoS protection | Yes | Yes |
| **Cloudflare Free Managed Ruleset** (a small set of high-impact rules) | Yes (verify) | Yes |
| **Cloudflare Managed Ruleset** (full managed WAF) | **No** | Yes (verify) |
| **OWASP Core Ruleset** | **No** | Yes (verify) |
| Custom WAF rules | 5 (verify) | 20 (verify) |
| Rate-limiting rules | 1, with limited matching options (verify) | 2 (verify) |
| Bot Fight Mode / Super Bot Fight Mode | Bot Fight Mode (cannot be bypassed per path; see below) | Super Bot Fight Mode (configurable) |
| Authenticated Origin Pulls with your own certificate, per hostname (mTLS to origin; used by this design) | (verify) | (verify) |

**Recommendation:** **Pro for production** (managed WAF + OWASP rules + more rules), **Free for staging**. Do not assume Free has the managed WAF.

## DNS (per environment)

| Record | Type | Proxy | Target |
|---|---|---|---|
| `<domain_name>` (e.g. `app.example.com`) | CNAME | **Proxied** (orange) | Terraform output `alb_dns_name` |
| ACM validation record(s) | CNAME | **DNS only** (grey) | Terraform output `certificate_validation_records` |

## SSL/TLS settings

- SSL mode: **Full (strict)**. The ALB presents a valid ACM certificate for the hostname.
- Always Use HTTPS: on. Minimum TLS version: 1.2.
- HSTS: enable only after production is stable; start with a short max-age.

## Caching: static assets only

| Rule (Cache Rules) | Match | Action |
|---|---|---|
| 1. Never cache the API | URI path starts with `/api/` | **Bypass cache** |
| 2. Cache hashed assets | URI path starts with `/assets/` | Eligible for cache; edge TTL 1 month (Vite file names change on every build) |
| 3. Everything else (`index.html`, SPA routes) | default | Not cached (Cloudflare doesn't cache HTML by default; don't add "cache everything") |

Authenticated API responses are therefore never cached. Rule 1 is an explicit belt-and-braces bypass.

## WAF baseline

1. Turn on the managed rulesets (Pro) in **log mode for 1 week**, then switch them to block. Free: turn on the Free Managed Ruleset.
2. Custom rules, in order:
   - **Skip for Jira webhooks and OAuth callback:** for `/api/integrations/jira/webhook` and `/api/integrations/jira/oauth/callback`, skip the managed rules that are known to false-positive on JSON bodies, and skip Super Bot Fight Mode (Pro). Keep rate limiting on. The app's own verification still applies (webhook secret/JWT and OAuth `state`).
   - **Block methods the app doesn't use** (e.g. TRACE, CONNECT).
   - Optional, staging only: **country/IP allow-list** so the public can't reach staging.
3. **Do not enable Bot Fight Mode on the Free plan.** It cannot be skipped per path and may challenge Atlassian's webhook calls, silently breaking Jira sync. Use Super Bot Fight Mode on Pro, with the skip rule above.

## API rate limiting

| Plan | Rule |
|---|---|
| Free (1 rule) | `/api/*`, per IP, e.g. 300 requests / 1 minute → block for 1 minute (verify the period options available on Free) |
| Pro (2 rules) | Rule A as above. Rule B: stricter limit on auth-sensitive paths (e.g. `/api/integrations/jira/oauth/*`, 20 / minute per IP). |

Thresholds are starting points; tune them from Cloudflare analytics after a week. The webhook path is **not** challenged: rate limiting only blocks abusive volume.

## Origin protection (Cloudflare + approved health checks only)

1. **ALB security group** allows 443 only from Cloudflare's ranges (`cloudflare_ipv4_cidrs` / `cloudflare_ipv6_cidrs`). Add an external uptime checker's ranges to `extra_origin_ipv4_cidrs` only if approved. AWS's own ALB health checks run inside the VPC and are unaffected.
2. **ALB host-header rule:** only the configured hostname is forwarded; scanners hitting the raw `*.elb.amazonaws.com` name get 404.
3. **Authenticated Origin Pulls (now part of the design):** per-hostname AOP with a RevPilot-owned client certificate; the ALB listener runs mutual TLS in `verify` mode against RevPilot's CA only. Full design, evaluation, tests, rotation and expiry monitoring: `docs/origin-authentication.md`. Staging additionally sits behind Cloudflare Access (`docs/staging-safety.md`).
4. Before each apply, compare the defaults with https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6.

Defaults embedded in `modules/stack` (from Cloudflare's published list as I know it; **verify**):
IPv4: 173.245.48.0/20, 103.21.244.0/22, 103.22.200.0/22, 103.31.4.0/22, 141.101.64.0/18, 108.162.192.0/18, 190.93.240.0/20, 188.114.96.0/20, 197.234.240.0/22, 198.41.128.0/17, 162.158.0.0/15, 104.16.0.0/13, 104.24.0.0/14, 172.64.0.0/13, 131.0.72.0/22
IPv6: 2400:cb00::/32, 2606:4700::/32, 2803:f800::/32, 2405:b500::/32, 2405:8100::/32, 2a06:98c0::/29, 2c0f:f248::/32

## Order of operations at go-live (after approval)

0. Create the origin-pull CA and client certificate, commit the CA bundle, upload the client certificate to Cloudflare and enable per-hostname AOP (`docs/origin-authentication.md`).
1. `terraform apply` → copy `certificate_validation_records` into Cloudflare as **DNS only**.
2. Wait for ACM to show "Issued", then set `wait_for_certificate_validation = true` and apply again.
3. Create the proxied CNAME. Set SSL to Full (strict), then add the cache, WAF and rate-limit rules above.
4. Update the Atlassian developer console redirect URL to `https://<domain>/api/integrations/jira/oauth/callback`. Test the OAuth connection and one webhook (staging uses the Atlassian **test** app only).
5. Run `scripts/verify-origin-auth.sh <alb-dns> <domain>`: a direct request must be refused and a request through Cloudflare must return 200.
