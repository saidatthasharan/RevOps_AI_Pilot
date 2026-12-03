locals {
  # The CA bundle is a PUBLIC certificate file committed per environment (never a private key).
  origin_ca_bundle_file = "${path.module}/origin-ca/ca-bundle.pem"
  origin_ca_bundle_pem  = var.origin_mtls_ca_bundle_pem != null ? var.origin_mtls_ca_bundle_pem : (fileexists(local.origin_ca_bundle_file) ? file(local.origin_ca_bundle_file) : "")
  runs_app_tasks        = var.desired_count > 0
}

# Deployment gates. These make `terraform plan` FAIL (not just warn) when a release condition is unmet.
resource "terraform_data" "deployment_gates" {
  input = var.environment

  lifecycle {
    precondition {
      condition     = var.environment != "staging" || var.data_classification == "synthetic"
      error_message = "GATE: staging must hold synthetic data only (data_classification = \"synthetic\")."
    }
    precondition {
      condition     = var.environment != "staging" || !local.runs_app_tasks || (var.staging_access_control_confirmed && var.staging_no_live_credentials_confirmed)
      error_message = "GATE: staging may not run app tasks until access control (Cloudflare Access) and sandbox-only credentials are confirmed. See docs/staging-safety.md."
    }
    precondition {
      condition     = var.environment != "production" || !local.runs_app_tasks || var.app_release_gate_confirmed
      error_message = "GATE: production may not run app tasks until audit C1/C2/H1-H3, versioned migrations, trust proxy and /api/readyz are fixed and verified. See docs/decisions.md."
    }
    precondition {
      condition     = var.environment != "production" || lookup(var.app_environment, "REVPILOT_DEMO_MODE", "false") == "false"
      error_message = "GATE: demo mode must be off in production."
    }
    precondition {
      condition     = !local.runs_app_tasks || var.origin_mtls_enabled
      error_message = "GATE: app tasks may not run without origin authentication (origin_mtls_enabled = true)."
    }
  }
}

module "stack" {
  source = "../../modules/stack"

  environment                     = var.environment
  domain_name                     = var.domain_name
  vpc_cidr                        = var.vpc_cidr
  az_count                        = var.az_count
  nat_gateway_mode                = var.nat_gateway_mode
  enable_interface_endpoints      = var.enable_interface_endpoints
  enable_flow_logs                = var.enable_flow_logs
  extra_origin_ipv4_cidrs         = var.extra_origin_ipv4_cidrs
  health_check_path               = var.health_check_path
  wait_for_certificate_validation = var.wait_for_certificate_validation
  origin_mtls_enabled             = var.origin_mtls_enabled
  origin_mtls_ca_bundle_pem       = local.origin_ca_bundle_pem
  origin_client_cert_not_after    = var.origin_client_cert_not_after
  origin_ca_not_after             = var.origin_ca_not_after
  image_tag                       = var.image_tag
  task_cpu                        = var.task_cpu
  task_memory                     = var.task_memory
  cpu_architecture                = var.cpu_architecture
  desired_count                   = var.desired_count
  autoscaling_min                 = var.autoscaling_min
  autoscaling_max                 = var.autoscaling_max
  readonly_root_filesystem        = var.readonly_root_filesystem
  enable_gemini                   = var.enable_gemini
  db_instance_class               = var.db_instance_class
  db_engine_version               = var.db_engine_version
  db_allocated_storage            = var.db_allocated_storage
  db_max_allocated_storage        = var.db_max_allocated_storage
  db_multi_az                     = var.db_multi_az
  db_backup_retention_days        = var.db_backup_retention_days
  db_max_connections_alarm        = var.db_max_connections_alarm
  deletion_protection             = var.deletion_protection
  log_retention_days              = var.log_retention_days
  app_environment                 = var.app_environment
  alert_emails                    = var.alert_emails
  monthly_budget_usd              = var.monthly_budget_usd
  budget_tag_filter               = var.budget_tag_filter
}
