# Origin authentication: Cloudflare → AWS ALB

Status: **implemented in Terraform and tested offline. Not deployed. Cloudflare has not been changed.**

## Layers (all three are kept)

| Layer | What it stops | Where |
|---|---|---|
| 1. ALB security group allows 443 only from Cloudflare IP ranges | Anyone on the internet who is not Cloudflare | `modules/security_groups` |
| 2. **ALB mutual TLS, mode `verify`, trust store = RevPilot's own origin-pull CA** | Requests that come through Cloudflare's network but not from **RevPilot's** Cloudflare zone (other Cloudflare customers or Workers pointing at our ALB), plus any direct connection | `modules/alb` (`aws_lb_trust_store`, listener `mutual_authentication`) |
| 3. ALB host-header rule (unknown host → 404) | Requests for any hostname other than the approved one | `modules/alb` |

Layer 2 is the new control. Without it, layer 1 alone would let any Cloudflare account reach the ALB, because all Cloudflare customers share the same IP ranges.

## Options evaluated

| Option | Verdict | Why |
|---|---|---|
| Zone-level AOP with **Cloudflare's shared certificate** | **Rejected** | Cloudflare's docs say this certificate isn't exclusive to your account and only proves the request came from Cloudflare's network. Any Cloudflare customer would pass. |
| **Zone-level AOP with a RevPilot-owned certificate** | **Accepted** (one zone) | Every proxied request on the zone presents RevPilot's certificate. |
| **Per-hostname AOP with a RevPilot-owned certificate** | **Recommended** | This is the method Cloudflare's own *"Set up Authenticated Origin Pulls with AWS"* guide uses with ALB mTLS verify. It allows **different certificates for staging and production** on the same zone. Per-hostname certificates take precedence over zone-level ones. |
| Secret header added by a Cloudflare Transform Rule, checked by an ALB rule | Fallback only | Works on any plan, but the secret travels in every request and is visible to anyone with Cloudflare dashboard access. Weaker than mTLS. |
| Cloudflare Tunnel (no public ALB) | Future option | Removes the public origin entirely, but adds the `cloudflared` agent and a different ingress design. Re-evaluate later. |

**AWS ALB mTLS integration (evaluated):**
- ALB supports mutual TLS modes `off`, `passthrough` and `verify`.
- In `verify` mode the ALB checks the client certificate against a **trust store** built from a CA bundle in S3, and rejects the TLS connection if authentication fails. Certificate revocation lists (CRLs) can be added.
- Expired client certificates are rejected unless `ignore_client_certificate_expiry` is set; it is set to `false` here.
- TLS session resumption isn't supported with mTLS. That adds a little handshake work per new connection, which doesn't matter at this scale.
- AWS describes mTLS as "pay for what you use". I couldn't confirm whether it changes LCU consumption, so the cost model adds no separate line for it.

Sources (via web search, 2026-12-03; the pages themselves couldn't be fetched from the build environment):
- Cloudflare: *Set up Authenticated Origin Pulls with AWS* (developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/aws-alb-integration/)
- Cloudflare: *Authenticated origin pulls*, plus the zone-level and per-hostname set-up pages
- AWS: *Mutual authentication with TLS in Application Load Balancer*, and the AWS News Blog post introducing ALB mTLS (Nov 2023)

## What Terraform builds (per environment)

- A private S3 bucket (`<env>-origin-ca-*`): versioned, public access blocked, TLS-only. It holds `origin-pull-ca-bundle.pem`, the **public** CA certificate(s) only.
- `aws_lb_trust_store` built from that object. The object version is pinned, so a bundle change updates the trust store.
- HTTPS listener `mutual_authentication { mode = "verify", ignore_client_certificate_expiry = false }`.
- ALB **connection logs**, which record each TLS handshake including rejected client certificates, next to the access logs.
- Guards that fail `terraform plan`:
  - the bundle is missing or not a certificate;
  - the bundle contains a private key;
  - app tasks would run with `origin_mtls_enabled = false` (deployment gate).
- Expiry warnings on every plan: client certificate within 30 days, CA within 90 days (`check` blocks).
- Alarms:
  - `client-tls-errors` (ALB `ClientTLSNegotiationErrorCount` > 20 in 5 minutes). Because only Cloudflare IPs can connect, a spike most likely means the Cloudflare certificate is broken. Whether ALB counts mTLS rejections in this metric is **not verified**; the connection logs are the authoritative record.
  - `alb-certificate-expiry` (ACM `DaysToExpiry` < 30).

## Proof that direct requests without the certificate are rejected

| Evidence | Type | Result |
|---|---|---|
| `scripts/test_origin_mtls.py` | **Functional, local.** A real TLS server configured like the ALB listener (client certificate required, RevPilot CA only, expiry enforced). Real handshakes with throwaway certificates. | No certificate → rejected (`certificate required` alert)<br>Certificate from another CA → rejected (`unknown ca`)<br>Expired RevPilot certificate → rejected (`certificate expired`)<br>Valid RevPilot certificate → **HTTP 200** |
| `modules/alb/tests/origin_auth.tftest.hcl` | **Configuration, mocked plan.** | Listener is `verify`; expiry not ignored; trust store built from the RevPilot bundle only; empty bundle refused; bundle containing a private key refused; expiry warning fires |
| `envs/*/tests` `app_tasks_require_origin_authentication` | Deployment gate | Plan fails if tasks would run without origin mTLS |
| `scripts/verify-origin-auth.sh` | **Post-deployment, real ALB.** Not run, because nothing is deployed. | Must show a direct request refused and a request through Cloudflare returning 200 |

Limitation: the local test proves the rule. It doesn't prove AWS's implementation, which is what `verify-origin-auth.sh` is for after an approved deployment.

## Set-up procedure (after approval; nothing here has been done)

Do this once per environment, from an administrator's machine. Keep CA private keys **offline** (password manager vault or hardware token), never in Git, S3, Terraform or CI.

```bash
# 1. Create the environment's origin-pull CA (10 years)
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
  -subj "/CN=RevPilot production origin-pull CA" -keyout ca.key -out ca-bundle.pem \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
```

```bash
# 2. Create the client certificate Cloudflare will present (1 year)
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=cloudflare-origin-pull" \
  -keyout client.key -out client.csr
printf "basicConstraints=CA:FALSE\nextendedKeyUsage=clientAuth\n" > client.ext
openssl x509 -req -in client.csr -CA ca-bundle.pem -CAkey ca.key -CAcreateserial -days 365 -extfile client.ext -out client.pem
```

3. Commit **only** `ca-bundle.pem` to `envs/<env>/origin-ca/ca-bundle.pem`. Terraform refuses a bundle that contains a key. Set `origin_ca_not_after` and `origin_client_cert_not_after` in `terraform.tfvars`. Read each date with `openssl x509 -enddate -noout -in <file>` (prints e.g. `notAfter=Dec  3 05:19:33 2027 GMT`) and write it in RFC 3339 form (`2027-12-03T05:19:33Z`).
4. Upload `client.pem` + `client.key` to Cloudflare as a **per-hostname AOP certificate** for the environment's hostname, then enable AOP for that hostname. Use the Cloudflare API, following Cloudflare's AWS ALB guide. Then delete the local copy of `client.key`; Cloudflare holds it.
5. Approved `terraform apply` → `scripts/verify-origin-auth.sh <alb-dns> <hostname>`.

**Order matters:** enable AOP in Cloudflare **before** the listener switches to `verify`, or the site goes down. On a brand-new environment this is automatic, because there's no traffic before the DNS record is created.

## Rotation

| Item | Lifetime | Rotation | Downtime |
|---|---|---|---|
| Client certificate (in Cloudflare) | 1 year | At 30 days before expiry (plan warning + calendar): issue a new client certificate from the **same CA**, upload it to Cloudflare, switch the hostname association, check with `verify-origin-auth.sh`, then delete the old one. **No AWS change.** | None |
| Origin-pull CA | 10 years, or immediately on suspected compromise | 1) Put **old + new** CA in `ca-bundle.pem` → apply (trust store accepts both). 2) Issue a client certificate from the new CA → Cloudflare. 3) Check. 4) Remove the old CA from the bundle → apply. | None |
| Compromised client key | — | Issue a new client certificate immediately, and add a CRL to the trust store (`aws_lb_trust_store_revocation`) or rotate the CA | None if done in this order |
| ALB server certificate (ACM) | ~13 months, auto-renewed | Automatic. The DNS validation CNAME must stay in Cloudflare. `alb-certificate-expiry` alarm at < 30 days. | None |

## Expiry monitoring

1. `terraform plan` (CI runs it weekly once set up) prints a **check warning** when the client certificate is within 30 days or the CA within 90 days.
2. CloudWatch alarm `alb-certificate-expiry` covers the ACM certificate.
3. CloudWatch alarm `client-tls-errors`, plus ALB connection logs, catch a certificate that has already failed.
4. Calendar reminders for both dates, owned by a named person (decision D8).
5. Cloudflare's own notifications for AOP certificate expiry: **not verified**. Check the Cloudflare Notifications page once set up.
