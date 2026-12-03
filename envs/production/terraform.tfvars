# PRODUCTION — "small production" profile (see docs/cost-estimate.md).
# For the resilient profile, see resilient.tfvars.example.
# Non-secret settings only. Placeholders marked REPLACE need founder input (see docs/decisions.md).

aws_account_id = "000000000000" # REPLACE with the production AWS account ID
environment    = "production"

data_classification = "customer"
domain_name         = "app.example.com" # REPLACE

vpc_cidr         = "10.30.0.0/16"
az_count         = 2
nat_gateway_mode = "single"

# Two tasks in two zones so one zone or one task can fail without downtime.
task_cpu        = 512
task_memory     = 1024
desired_count   = 2
autoscaling_min = 2
autoscaling_max = 4

db_instance_class        = "db.t4g.small"
db_allocated_storage     = 50
db_max_allocated_storage = 200
db_multi_az              = false # founder decision: true roughly doubles DB cost
db_backup_retention_days = 14
db_max_connections_alarm = 100

deletion_protection = true
log_retention_days  = 90

# Origin authentication. Place the production origin-pull CA at envs/production/origin-ca/ca-bundle.pem.
origin_mtls_enabled = true

# Stays false until the app security fixes are merged and verified (docs/decisions.md).
app_release_gate_confirmed = false

app_environment = {
  REVPILOT_DEMO_MODE = "false"
}

alert_emails       = ["alerts@example.com"] # REPLACE
monthly_budget_usd = 250
