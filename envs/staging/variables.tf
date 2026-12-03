variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "aws_account_id" {
  description = "Guard rail: Terraform refuses to run against any other account."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account ID."
  }
}

variable "environment" {
  type = string
}

variable "domain_name" {
  type = string
}

variable "vpc_cidr" {
  type = string
}

variable "az_count" {
  type = number
}

variable "nat_gateway_mode" {
  type = string
}

variable "enable_interface_endpoints" {
  type    = bool
  default = false
}

variable "enable_flow_logs" {
  type    = bool
  default = true
}

variable "extra_origin_ipv4_cidrs" {
  type    = list(string)
  default = []
}

variable "health_check_path" {
  type    = string
  default = "/api/healthz"
}

variable "wait_for_certificate_validation" {
  type    = bool
  default = false
}

variable "image_tag" {
  description = "Git commit SHA of the image to deploy. Supplied by CI: -var image_tag=<sha>."
  type        = string
  validation {
    condition     = can(regex("^[0-9a-f]{7,40}$", var.image_tag))
    error_message = "image_tag must be a Git commit SHA (7-40 lowercase hex characters), never 'latest'."
  }
}

variable "task_cpu" {
  type = number
}

variable "task_memory" {
  type = number
}

variable "cpu_architecture" {
  type    = string
  default = "X86_64"
}

variable "desired_count" {
  type = number
}

variable "autoscaling_min" {
  type = number
}

variable "autoscaling_max" {
  type = number
}

variable "readonly_root_filesystem" {
  type    = bool
  default = true
}

variable "origin_mtls_enabled" {
  description = "Cloudflare Authenticated Origin Pulls enforced by ALB mTLS. Deployment gates require true."
  type        = bool
  default     = true
}

variable "origin_mtls_ca_bundle_pem" {
  description = "Origin-pull CA bundle (PEM, public). Null = read envs/<env>/origin-ca/ca-bundle.pem."
  type        = string
  default     = null
}

variable "origin_client_cert_not_after" {
  description = "Expiry of the client certificate uploaded to Cloudflare (RFC 3339), e.g. 2027-12-01T00:00:00Z."
  type        = string
  default     = null
}

variable "origin_ca_not_after" {
  description = "Expiry of the origin-pull CA certificate (RFC 3339)."
  type        = string
  default     = null
}

variable "data_classification" {
  description = "synthetic = demo/test data only (required for staging). customer = real customer data (production only)."
  type        = string
  validation {
    condition     = contains(["synthetic", "customer"], var.data_classification)
    error_message = "data_classification must be synthetic or customer."
  }
}

variable "staging_access_control_confirmed" {
  description = "Gate: a named reviewer confirms Cloudflare Access (or equivalent) restricts staging to the team. Required before staging runs any task."
  type        = bool
  default     = false
}

variable "staging_no_live_credentials_confirmed" {
  description = "Gate: a named reviewer confirms staging secrets are sandbox/test credentials only (Clerk dev instance, Jira test app, no live Gemini key, synthetic DB)."
  type        = bool
  default     = false
}

variable "app_release_gate_confirmed" {
  description = "Gate: a named reviewer confirms the app fixes are merged and verified: audit C1, C2, H1, H2, H3, versioned migrations, trust proxy, /api/readyz. Required before production runs any task."
  type        = bool
  default     = false
}

variable "enable_gemini" {
  type    = bool
  default = false
}

variable "db_instance_class" {
  type = string
}

variable "db_engine_version" {
  type    = string
  default = "16"
}

variable "db_allocated_storage" {
  type = number
}

variable "db_max_allocated_storage" {
  type = number
}

variable "db_multi_az" {
  type = bool
}

variable "db_backup_retention_days" {
  type = number
}

variable "db_max_connections_alarm" {
  type = number
}

variable "deletion_protection" {
  type = bool
}

variable "log_retention_days" {
  type = number
}

variable "app_environment" {
  description = "Non-secret runtime settings."
  type        = map(string)
  default     = {}
}

variable "alert_emails" {
  type = list(string)
}

variable "monthly_budget_usd" {
  type = number
}

variable "budget_tag_filter" {
  type    = string
  default = ""
}
