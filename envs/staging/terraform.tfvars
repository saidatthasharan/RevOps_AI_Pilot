# STAGING — non-secret settings only. Secret values live in AWS Secrets Manager, never here.
# Placeholders marked REPLACE need founder input (see docs/decisions.md).

aws_account_id = "000000000000" # REPLACE with the staging AWS account ID
environment    = "staging"

# Staging holds SYNTHETIC data only until audit findings C1/C2 are fixed (see docs/staging-safety.md).
data_classification = "synthetic"
domain_name         = "staging.example.com" # REPLACE

# Network: 2 zones, one NAT gateway (cheapest option that still keeps tasks private).
vpc_cidr         = "10.20.0.0/16"
az_count         = 2
nat_gateway_mode = "single"

# Containers: one small task.
task_cpu        = 512
task_memory     = 1024
desired_count   = 1
autoscaling_min = 1
autoscaling_max = 2

# Database: smallest Graviton instance, single zone, 7-day backups.
db_instance_class        = "db.t4g.micro"
db_allocated_storage     = 20
db_max_allocated_storage = 50
db_multi_az              = false
db_backup_retention_days = 7
db_max_connections_alarm = 60

# Staging can be torn down; production cannot.
deletion_protection = false
log_retention_days  = 14

# Origin authentication (Cloudflare Authenticated Origin Pulls -> ALB mTLS).
# Place the staging origin-pull CA certificate at envs/staging/origin-ca/ca-bundle.pem.
origin_mtls_enabled = true

# Gates stay false until a named reviewer confirms them (docs/staging-safety.md).
staging_access_control_confirmed      = false
staging_no_live_credentials_confirmed = false

app_environment = {
  REVPILOT_DEMO_MODE = "true"
}

alert_emails       = ["alerts@example.com"] # REPLACE
monthly_budget_usd = 150
