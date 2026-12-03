#!/usr/bin/env python3
"""RevPilot AWS cost model. Prints docs/cost-estimate.md.

    python3 scripts/cost_model.py > docs/cost-estimate.md

Every unit price below is copied from the AWS Price List API files for ap-south-1 (publication
dates noted per line), downloaded on 2026-12-03. Usage volumes are ASSUMPTIONS, stated per
scenario. Change an assumption here and re-run; never edit the generated tables by hand.
"""
H = 730  # hours per month

# ---- Confirmed unit prices, AWS Price List API, ap-south-1 (USD) ----
P = {
    "fargate_vcpu_h": 0.04256,       # AmazonECS 2026-11-25, Linux x86
    "fargate_gb_h": 0.004655,        # AmazonECS 2026-11-25
    "fargate_arm_vcpu_h": 0.02383,   # AmazonECS 2026-11-25, Linux ARM64
    "fargate_arm_gb_h": 0.00261,     # AmazonECS 2026-11-25
    "fargate_eph_gb_h": 0.000127,    # AmazonECS 2026-11-25, beyond the 20 GiB included per task
    "alb_h": 0.0239,                 # AWSELB 2026-11-25
    "alb_lcu_h": 0.008,              # AWSELB 2026-11-25
    "nat_h": 0.056,                  # EC2 price list (NatGateway-Hours)
    "nat_gb": 0.056,                 # EC2 price list (NatGateway-Bytes)
    "ipv4_h": 0.005,                 # AmazonVPC 2026-11-30, in-use public IPv4
    "vpce_az_h": 0.013,              # AmazonVPC 2026-11-30, interface endpoint per AZ
    "vpce_gb": 0.01,                 # AmazonVPC 2026-11-30
    "xaz_gb": 0.01,                  # AWSDataTransfer 2026-11-19, per GB, charged in EACH direction
    "egress_gb": 0.1093,             # AWSDataTransfer 2026-11-19, first 10 TB/month after free 100 GB
    "rds": {                         # AmazonRDS 2026-12-02, PostgreSQL, per hour (single-AZ, Multi-AZ)
        "db.t4g.micro": (0.021, 0.042), "db.t4g.small": (0.042, 0.084),
        "db.t4g.medium": (0.084, 0.167), "db.m7g.large": (0.240, 0.479)},
    "rds_vcpu": {"db.t4g.micro": 2, "db.t4g.small": 2, "db.t4g.medium": 2, "db.m7g.large": 2},
    "rds_gp3_gb": (0.131, 0.262),    # AmazonRDS, gp3 GB-month (single, Multi-AZ)
    "rds_backup_gb": 0.095,          # AmazonRDS, backup storage beyond 100% of provisioned storage
    "rds_cpu_credit": 0.075,         # AmazonRDS 2026-12-02, PostgreSQL T4g surplus credits per vCPU-hour
    "secret": 0.40,                  # AWSSecretsManager 2026-11-25, per secret-month
    "secret_10k_calls": 0.05,
    "kms_key": 1.00,                 # awskms 2026-11-25
    "kms_10k_req": 0.03,
    "ecr_gb": 0.10,                  # AmazonECR 2026-11-27
    "cw_ingest_gb": 0.67,            # AmazonCloudWatch 2026-11-25 (custom and vended Standard class)
    "cw_store_gb": 0.03,
    "cw_metric": 0.30,               # first 10k metrics
    "cw_alarm": 0.10,
    "s3_gb": 0.025,                  # AmazonS3 2026-11-29, Standard first 50 TB
    "s3_put_1k": 0.005,
    "sqs_million": 0.40,             # AWSQueueService 2026-11-25 (first 1M requests/month free)
}
CLOUDFLARE_PRO_MONTHLY = 25.0  # cloudflare.com/plans, as reported by web search 2026-12-03 (verify)
CLOUDFLARE_PRO_ANNUAL_PER_MONTH = 20.0  # $240/year billed annually (verify)
GST = 0.18

SCENARIOS = [
    dict(key="staging", title="Staging", az=2, nat="single", tasks=1, cpu=0.5, mem=1, lcu=0.5,
         nat_gb=10, egress_gb=20, appdb_gb=5, rds="db.t4g.micro", multi_az=False, rds_gb=20,
         backup_extra_gb=0, logs_gb=2, logs_stored_gb=1, vended_gb=0.5, ci_metrics=10, ecr_gb=9,
         s3_logs_gb=2, s3_puts_k=20, kms_req_10k=3, cloudflare="Free"),
    dict(key="small", title="Small production", az=2, nat="single", tasks=2, cpu=0.5, mem=1, lcu=1,
         nat_gb=50, egress_gb=150, appdb_gb=30, rds="db.t4g.small", multi_az=False, rds_gb=50,
         backup_extra_gb=0, logs_gb=10, logs_stored_gb=30, vended_gb=2, ci_metrics=12, ecr_gb=9,
         s3_logs_gb=10, s3_puts_k=60, kms_req_10k=10, cloudflare="Pro"),
    dict(key="resilient", title="Resilient production", az=3, nat="per_az", tasks=3, cpu=1, mem=2, lcu=3,
         nat_gb=200, egress_gb=500, appdb_gb=100, rds="db.t4g.medium", multi_az=True, rds_gb=100,
         backup_extra_gb=50, logs_gb=40, logs_stored_gb=120, vended_gb=6, ci_metrics=15, ecr_gb=9,
         s3_logs_gb=40, s3_puts_k=200, kms_req_10k=30, cloudflare="Pro"),
]
ALARMS = 13  # 11 in modules/monitoring map + p95 latency + certificate expiry
SECRETS = 10  # 9 app/migration secret containers + 1 RDS-managed admin secret


def lines(s):
    nat_count = s["az"] if s["nat"] == "per_az" else 1
    other_az = (s["az"] - 1) / s["az"]
    rds_h = P["rds"][s["rds"]][1 if s["multi_az"] else 0]
    gp3 = P["rds_gp3_gb"][1 if s["multi_az"] else 0]
    L = []
    add = lambda group, item, basis, usd: L.append((group, item, basis, usd))
    add("Compute", "Fargate vCPU + memory", f'{s["tasks"]} task(s) x {s["cpu"]} vCPU / {s["mem"]} GB, x86, 730 h',
        s["tasks"] * (s["cpu"] * P["fargate_vcpu_h"] + s["mem"] * P["fargate_gb_h"]) * H)
    add("Compute", "Fargate ephemeral storage", "default 20 GiB per task is included", 0.0)
    add("Load balancer", "ALB hours", "730 h", P["alb_h"] * H)
    add("Load balancer", "ALB LCUs", f'{s["lcu"]} LCU average (assumed)', s["lcu"] * P["alb_lcu_h"] * H)
    add("Network", "Public IPv4 addresses", f'{s["az"]} ALB + {nat_count} NAT = {s["az"] + nat_count} IPs',
        (s["az"] + nat_count) * P["ipv4_h"] * H)
    add("Network", "NAT gateway hours", f'{nat_count} gateway(s) ({s["nat"]})', nat_count * P["nat_h"] * H)
    add("Network", "NAT data processing", f'{s["nat_gb"]} GB through NAT (Clerk, Atlassian, Gemini, image pulls)',
        s["nat_gb"] * P["nat_gb"])
    xaz_nat = 0 if s["nat"] == "per_az" else s["nat_gb"] * other_az * 2 * P["xaz_gb"]
    add("Network", "Cross-AZ: tasks to NAT", "per-AZ NAT keeps traffic in-zone" if s["nat"] == "per_az"
        else f'{other_az:.0%} of NAT traffic crosses zones, $0.01/GB each way', xaz_nat)
    add("Network", "Cross-AZ: tasks to database", f'{s["appdb_gb"]} GB app<->DB, {other_az:.0%} cross-zone, $0.01/GB each way',
        s["appdb_gb"] * other_az * 2 * P["xaz_gb"])
    add("Network", "Cross-AZ: ALB to tasks", "not charged for ALB (AWS statement, verify)", 0.0)
    add("Network", "Internet egress (to Cloudflare)", f'{s["egress_gb"]} GB, first 100 GB/month free per account (or org)',
        max(0, s["egress_gb"] - 100) * P["egress_gb"])
    add("Network", "VPC interface endpoints", "off (see comparison below)", 0.0)
    add("Database", f'RDS {s["rds"]} {"Multi-AZ" if s["multi_az"] else "single-AZ"}', "730 h", rds_h * H)
    add("Database", "RDS gp3 storage", f'{s["rds_gb"]} GB (3,000 IOPS baseline included under 400 GB)', s["rds_gb"] * gp3)
    add("Database", "RDS backup storage", "free up to 100% of provisioned storage" + (f'; {s["backup_extra_gb"]} GB beyond' if s["backup_extra_gb"] else ""),
        s["backup_extra_gb"] * P["rds_backup_gb"])
    add("Database", "RDS CPU credits (T4g unlimited)", "assumed $0: average CPU below baseline; see sensitivity", 0.0)
    add("Database", "Multi-AZ replication traffic", "not charged (AWS RDS pricing page, verify)", 0.0)
    add("Security", "Secrets Manager", f"{SECRETS} secrets + API calls", SECRETS * P["secret"] + 0.05)
    add("Security", "KMS", f'1 key + {s["kms_req_10k"] * 10}k requests', P["kms_key"] + s["kms_req_10k"] * P["kms_10k_req"])
    add("Images", "ECR storage", f'{s["ecr_gb"]} GB (about 30 kept images)', s["ecr_gb"] * P["ecr_gb"])
    add("Observability", "CloudWatch Logs ingestion", f'{s["logs_gb"]} GB app + {s["vended_gb"]} GB flow/RDS logs',
        (s["logs_gb"] + s["vended_gb"]) * P["cw_ingest_gb"])
    add("Observability", "CloudWatch Logs retention", f'{s["logs_stored_gb"]} GB stored', s["logs_stored_gb"] * P["cw_store_gb"])
    add("Observability", "CloudWatch alarms", f"{ALARMS} alarms", ALARMS * P["cw_alarm"])
    add("Observability", "Container Insights metrics", f'about {s["ci_metrics"]} metrics (assumed count)', s["ci_metrics"] * P["cw_metric"])
    add("Observability", "S3: ALB access + connection logs, CA bundle", f'{s["s3_logs_gb"]} GB + {s["s3_puts_k"]}k PUTs',
        s["s3_logs_gb"] * P["s3_gb"] + s["s3_puts_k"] * P["s3_put_1k"])
    add("Cost control", "AWS Budgets", "assumed free tier (verify)", 0.0)
    return L


def money(x):
    return f"{x:,.2f}"


def main():
    out = []
    w = out.append
    w("# Cost estimate (monthly, USD, ap-south-1)\n")
    w("> Generated by `scripts/cost_model.py`. **Estimates, not quotes.** Unit prices are confirmed from the AWS Price "
      "List API (files dated 2026-11-19 to 2026-12-02, downloaded 2026-12-03). Usage volumes are assumptions listed in "
      "each row. Cloudflare prices come from a web search on 2026-12-03 (verify at cloudflare.com/plans). "
      "Indian GST is shown separately.\n")
    totals = {}
    for s in SCENARIOS:
        L = lines(s)
        aws = sum(x[3] for x in L)
        totals[s["key"]] = (aws, L)
    w("## Summary\n")
    w("| Scenario | AWS | Cloudflare (annual / monthly billing) | Total before tax | Total incl. 18% GST (if applicable) |")
    w("|---|---:|---:|---:|---:|")
    w("| Dev (local / Replit) | 0.00 | 0 | **0.00** | 0.00 |")
    for s in SCENARIOS:
        aws = totals[s["key"]][0]
        cf_a, cf_m = (0, 0) if s["cloudflare"] == "Free" else (CLOUDFLARE_PRO_ANNUAL_PER_MONTH, CLOUDFLARE_PRO_MONTHLY)
        cf = "Free: 0" if s["cloudflare"] == "Free" else f"Pro: {cf_a:.0f} / {cf_m:.0f}"
        lo, hi = aws + cf_a, aws + cf_m
        tot = f"{money(lo)}" if lo == hi else f"{money(lo)} - {money(hi)}"
        gst = f"{money(lo * (1 + GST))}" if lo == hi else f"{money(lo * (1 + GST))} - {money(hi * (1 + GST))}"
        w(f'| {s["title"]} | {money(aws)} | {cf} | **{tot}** | {gst} |')
    w("")
    w("Staging + small production together: **"
      f'{money(totals["staging"][0] + totals["small"][0] + CLOUDFLARE_PRO_ANNUAL_PER_MONTH)} - '
      f'{money(totals["staging"][0] + totals["small"][0] + CLOUDFLARE_PRO_MONTHLY)}** per month before tax.\n')

    for s in SCENARIOS:
        aws, L = totals[s["key"]]
        w(f'## {s["title"]}: line by line\n')
        w("| Area | Item | Assumption / basis | USD/mo |")
        w("|---|---|---|---:|")
        for g, item, basis, usd in L:
            w(f"| {g} | {item} | {basis} | {money(usd)} |")
        w(f"| | **AWS total** | | **{money(aws)}** |\n")

    # NAT comparison
    w("## One NAT gateway vs one per Availability Zone\n")
    w("| Zones | NAT layout | NAT hours | NAT EIPs | Cross-AZ to NAT (100 GB/month example) | Monthly fixed + example |")
    w("|---|---|---:|---:|---:|---:|")
    for az in (2, 3):
        for mode in ("single", "per_az"):
            n = az if mode == "per_az" else 1
            hrs = n * P["nat_h"] * H
            ips = n * P["ipv4_h"] * H
            x = 0 if mode == "per_az" else 100 * (az - 1) / az * 2 * P["xaz_gb"]
            w(f"| {az} | {mode} | {money(hrs)} | {money(ips)} | {money(x)} | {money(hrs + ips + x + 100 * P['nat_gb'])} |")
    w("\nNAT data processing ($0.056/GB) is the same in both layouts. One NAT is cheaper but is a single-zone "
      "point of failure for outbound calls (Clerk, Atlassian, Gemini). A zone outage would break login and Jira sync "
      "even though tasks in other zones still run. Per-AZ NAT removes that, at about $44.53/month per extra zone "
      "(hours + IP).\n")

    w("## VPC interface endpoints (currently off)\n")
    for az in (2, 3):
        fixed = 4 * az * P["vpce_az_h"] * H
        w(f"- 4 endpoints (ECR API, ECR DKR, Logs, Secrets Manager) x {az} zones = **{money(fixed)}/month** fixed, plus $0.01/GB.")
    w("- They save $0.046/GB of NAT processing ($0.056 - $0.01) on AWS-bound traffic. Break-even at 2 zones is about "
      f"{4 * 2 * P['vpce_az_h'] * H / (P['nat_gb'] - P['vpce_gb']):,.0f} GB/month of ECR/Logs/Secrets traffic. Not reached at this scale.\n")

    w("## RDS CPU credits (T4g burstable instances)\n")
    w("RDS T4g instances run in *unlimited* mode: CPU above the instance's baseline is allowed, and sustained use beyond "
      "the earned credits is billed at **$0.075 per vCPU-hour** (confirmed price). Baselines are AWS's published T4g figures "
      "(micro 10%, small and medium 20% per vCPU; verify on the instance-type page). Example: a db.t4g.small averaging "
      f"50% CPU for a whole month = (50% - 20%) x 2 vCPU x 730 h x $0.075 = **${0.30 * 2 * 730 * 0.075:,.2f}/month extra**. "
      "The `rds-cpu-high` alarm (80%) warns before that becomes routine; at that point move to a larger or non-burstable class "
      f'(db.m7g.large Multi-AZ is {money(P["rds"]["db.m7g.large"][1] * H)}/month).\n')

    w("## Cloudflare: monthly vs annual billing\n")
    w(f"- Free: $0. Pro: **${CLOUDFLARE_PRO_MONTHLY:.0f}/month billed monthly**, or **${CLOUDFLARE_PRO_ANNUAL_PER_MONTH:.0f}/month billed annually "
      f"(${CLOUDFLARE_PRO_ANNUAL_PER_MONTH * 12:.0f}/year up front)**. Price is per domain (zone); staging and production on one zone share one plan.")
    w("- Recommendation: monthly billing for the first 2-3 months, then annual once the domain and plan are settled. "
      "Source: Cloudflare plans page via web search, 2026-12-03 (cloudflare.com itself was not reachable from the build environment). Verify before purchase.\n")

    w("## Indian taxes (separate from all figures above)\n")
    w("- AWS accounts with an Indian billing address are normally contracted with Amazon Web Services India Pvt. Ltd. (AISPL) "
      "and invoiced in INR with **GST at 18%** added. The table shows an 18% column for convenience.")
    w("- Cloudflare is a foreign supplier: GST may be charged on the invoice or payable by RevPilot under reverse charge, depending on registration status.")
    w("- If RevPilot is GST-registered, input tax credit may offset some or all of this. **Confirm with your chartered accountant.** Not modelled: TDS, foreign-exchange spread on USD card payments.\n")

    w("## Exactly what the Task 02 headline figures included (reconciliation)\n")
    w("| Task 02 figure | What it included | What it left out | Task 03 figure |")
    w("|---|---|---|---:|")
    w("| ~$123 staging | 1 task, ALB hours + 0.5 LCU, 3 IPv4, 1 NAT + 10 GB, RDS t4g.micro 20 GB, 10 secrets, 1 KMS key, 2 GB logs, 11 alarms, "
      "rough $4 for Container Insights + flow logs, ECR, S3 logs; Cloudflare Free | cross-AZ charges, KMS requests, connection logs, 2 new alarms, GST | "
      f'{money(totals["staging"][0])} |')
    w("| ~$200 small production | AWS ~$179 (2 tasks, 1 LCU, 1 NAT + 50 GB, RDS t4g.small 50 GB, 10 GB logs at 90 days, 50 GB billable egress) "
      "+ Cloudflare Pro at $20-25 | same as above | "
      f'{money(totals["small"][0])} + Pro {CLOUDFLARE_PRO_ANNUAL_PER_MONTH:.0f}-{CLOUDFLARE_PRO_MONTHLY:.0f} |')
    w("| ~$575 resilient production | AWS ~$550 (3 tasks 1 vCPU/2 GB, 3 NAT + 200 GB, RDS t4g.medium Multi-AZ 100 GB + 50 GB backups, "
      "40 GB logs, 400 GB billable egress) + Cloudflare Pro $25 | cross-AZ to DB, KMS requests, GST | "
      f'{money(totals["resilient"][0])} + Pro {CLOUDFLARE_PRO_ANNUAL_PER_MONTH:.0f}-{CLOUDFLARE_PRO_MONTHLY:.0f} |')
    w("\nNot included anywhere: AWS Support plans, Savings Plans or Reserved Instance discounts, free-tier credits, "
      "AWS WAF, Network Firewall, Clerk, Atlassian, Gemini or GitHub costs, and later-phase SQS/S3/worker resources (below).\n")

    w("## Later-phase components (not provisioned, not in totals)\n")
    w(f'- SQS + DLQ: first 1M requests/month free, then ${P["sqs_million"]:.2f} per million (confirmed). With 20-second long polling, '
      "an idle worker makes about 130k receives/month, so expect under $1/month at pilot scale. Plus 2 alarms ($0.20).")
    w(f'- Private S3 bucket: ${P["s3_gb"]}/GB-month Standard + ${P["s3_put_1k"]} per 1,000 PUTs (confirmed), plus KMS requests.')
    w("- Worker service: one more Fargate task, priced like the API tasks above, e.g. 0.25 vCPU / 0.5 GB x86 = "
      f'{money((0.25 * P["fargate_vcpu_h"] + 0.5 * P["fargate_gb_h"]) * H)}/month.')
    print("\n".join(out))


if __name__ == "__main__":
    main()
