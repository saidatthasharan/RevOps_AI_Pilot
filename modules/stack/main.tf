terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 6.0, < 7.0" }
  }
}

# Composes one complete, isolated RevPilot environment (staging or production).

variable "environment" {
  description = "staging or production"
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "project" {
  type    = string
  default = "revpilot"
}

variable "domain_name" {
  type = string
}

variable "vpc_cidr" {
  type = string
}

variable "az_count" {
  type    = number
  default = 2
}

variable "nat_gateway_mode" {
  type    = string
  default = "single"
}

variable "enable_interface_endpoints" {
  type    = bool
  default = false
}

variable "enable_flow_logs" {
  type    = bool
  default = true
}

# Cloudflare's published ranges as of the date in docs/cloudflare-plan.md.
# VERIFY against https://www.cloudflare.com/ips-v4 and /ips-v6 before every apply; they change rarely.
variable "cloudflare_ipv4_cidrs" {
  type = list(string)
  default = [
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
    "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
    "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  ]
}

variable "cloudflare_ipv6_cidrs" {
  type = list(string)
  default = [
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
    "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
  ]
}

variable "extra_origin_ipv4_cidrs" {
  description = "Additional approved sources allowed to reach the ALB (e.g. an external uptime checker). Keep empty unless approved."
  type        = list(string)
  default     = []
}

variable "origin_mtls_enabled" {
  type    = bool
  default = true
}

variable "origin_mtls_ca_bundle_pem" {
  type    = string
  default = ""
}

variable "origin_client_cert_not_after" {
  type    = string
  default = null
}

variable "origin_ca_not_after" {
  type    = string
  default = null
}

variable "enable_gemini" {
  description = "Inject GEMINI_API_KEY. ECS fails to start a task if a referenced secret has no value, so only enable after loading the key."
  type        = bool
  default     = false
}

variable "app_port" {
  type    = number
  default = 8080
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
  type = string
}

variable "task_cpu" {
  type    = number
  default = 512
}

variable "task_memory" {
  type    = number
  default = 1024
}

variable "cpu_architecture" {
  type    = string
  default = "X86_64"
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "autoscaling_min" {
  type    = number
  default = 1
}

variable "autoscaling_max" {
  type    = number
  default = 2
}

variable "readonly_root_filesystem" {
  type    = bool
  default = true
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_engine_version" {
  type    = string
  default = "16"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage" {
  type    = number
  default = 100
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "db_max_connections_alarm" {
  type    = number
  default = 60
}

variable "deletion_protection" {
  type    = bool
  default = true
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "app_environment" {
  description = "Non-secret runtime settings. NODE_ENV and PORT are set automatically."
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

locals {
  name = "${var.project}-${var.environment}"

  # Secrets the app reads at start-up (ENV VAR => secret short name). Values are loaded out of band.
  app_secret_map = merge(
    {
      DATABASE_URL              = "database-url"
      SESSION_SECRET            = "session-secret"
      CLERK_SECRET_KEY          = "clerk-secret-key"
      CLERK_PUBLISHABLE_KEY     = "clerk-publishable-key"
      JIRA_CLIENT_ID            = "jira-client-id"
      JIRA_CLIENT_SECRET        = "jira-client-secret"
      JIRA_TOKEN_ENCRYPTION_KEY = "jira-token-encryption-key"
      JIRA_OAUTH_STATE_SECRET   = "jira-oauth-state-secret"
    },
    var.enable_gemini ? { GEMINI_API_KEY = "gemini-api-key" } : {},
  )

  migration_secret_map = {
    DATABASE_URL = "database-migration-url"
  }

  secret_names = distinct(concat(values(local.app_secret_map), values(local.migration_secret_map)))

  app_environment = merge(
    {
      JIRA_REDIRECT_URI = "https://${var.domain_name}/api/integrations/jira/oauth/callback"
    },
    var.app_environment,
    {
      NODE_ENV = "production" # required for the Clerk proxy path in the app
      PORT     = tostring(var.app_port)
    },
  )
}

module "kms" {
  source = "../kms"
  name   = local.name
}

module "network" {
  source                     = "../network"
  name                       = local.name
  cidr_block                 = var.vpc_cidr
  az_count                   = var.az_count
  nat_gateway_mode           = var.nat_gateway_mode
  enable_interface_endpoints = var.enable_interface_endpoints
  enable_flow_logs           = var.enable_flow_logs
  flow_log_retention_days    = var.log_retention_days
  kms_key_arn                = module.kms.key_arn
}

module "security_groups" {
  source                    = "../security_groups"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  app_port                  = var.app_port
  origin_ingress_ipv4_cidrs = concat(var.cloudflare_ipv4_cidrs, var.extra_origin_ipv4_cidrs)
  origin_ingress_ipv6_cidrs = var.cloudflare_ipv6_cidrs
}

module "ecr" {
  source      = "../ecr"
  name        = "${var.project}/app-${var.environment}"
  kms_key_arn = module.kms.key_arn
}

module "alb" {
  source                          = "../alb"
  name                            = local.name
  vpc_id                          = module.network.vpc_id
  public_subnet_ids               = module.network.public_subnet_ids
  alb_sg_id                       = module.security_groups.alb_sg_id
  domain_name                     = var.domain_name
  app_port                        = var.app_port
  health_check_path               = var.health_check_path
  deletion_protection             = var.deletion_protection
  wait_for_certificate_validation = var.wait_for_certificate_validation
  origin_mtls_enabled             = var.origin_mtls_enabled
  origin_mtls_ca_bundle_pem       = var.origin_mtls_ca_bundle_pem
  origin_client_cert_not_after    = var.origin_client_cert_not_after
  origin_ca_not_after             = var.origin_ca_not_after
}

module "rds" {
  source                  = "../rds"
  name                    = local.name
  db_subnet_ids           = module.network.db_subnet_ids
  db_sg_id                = module.security_groups.db_sg_id
  kms_key_arn             = module.kms.key_arn
  engine_version          = var.db_engine_version
  instance_class          = var.db_instance_class
  allocated_storage       = var.db_allocated_storage
  max_allocated_storage   = var.db_max_allocated_storage
  multi_az                = var.db_multi_az
  backup_retention_period = var.db_backup_retention_days
  deletion_protection     = var.deletion_protection
}

module "secrets" {
  source       = "../secrets"
  name         = local.name
  kms_key_arn  = module.kms.key_arn
  secret_names = local.secret_names
}

module "ecs_service" {
  source                   = "../ecs_service"
  name                     = local.name
  kms_key_arn              = module.kms.key_arn
  ecr_repository_arn       = module.ecr.repository_arn
  ecr_repository_url       = module.ecr.repository_url
  image_tag                = var.image_tag
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  cpu_architecture         = var.cpu_architecture
  desired_count            = var.desired_count
  autoscaling_min          = var.autoscaling_min
  autoscaling_max          = var.autoscaling_max
  app_subnet_ids           = module.network.app_subnet_ids
  app_sg_id                = module.security_groups.app_sg_id
  target_group_arn         = module.alb.target_group_arn
  app_port                 = var.app_port
  container_health_path    = var.health_check_path
  environment              = local.app_environment
  secrets                  = { for env, short in local.app_secret_map : env => module.secrets.secret_arns[short] }
  migration_secrets        = { for env, short in local.migration_secret_map : env => module.secrets.secret_arns[short] }
  readonly_root_filesystem = var.readonly_root_filesystem
  log_retention_days       = var.log_retention_days
}

module "monitoring" {
  source                   = "../monitoring"
  name                     = local.name
  kms_key_arn              = module.kms.key_arn
  alert_emails             = var.alert_emails
  alb_arn_suffix           = module.alb.alb_arn_suffix
  target_group_arn_suffix  = module.alb.target_group_arn_suffix
  certificate_arn          = module.alb.certificate_arn
  ecs_cluster_name         = module.ecs_service.cluster_name
  ecs_service_name         = module.ecs_service.service_name
  min_running_tasks        = var.autoscaling_min
  db_instance_identifier   = module.rds.db_instance_identifier
  db_max_connections_alarm = var.db_max_connections_alarm
  monthly_budget_usd       = var.monthly_budget_usd
  budget_tag_filter        = var.budget_tag_filter
}

output "alb_dns_name" {
  value = module.alb.alb_dns_name
}

output "certificate_validation_records" {
  value = module.alb.certificate_validation_records
}

output "ecr_repository_url" {
  value = module.ecr.repository_url
}

output "ecs_cluster_name" {
  value = module.ecs_service.cluster_name
}

output "ecs_service_name" {
  value = module.ecs_service.service_name
}

output "migration_task_definition_family" {
  value = module.ecs_service.migration_task_definition_family
}

output "app_subnet_ids" {
  value = module.network.app_subnet_ids
}

output "app_security_group_id" {
  value = module.security_groups.app_sg_id
}

output "db_endpoint" {
  value = module.rds.endpoint
}

output "db_master_user_secret_arn" {
  value = module.rds.master_user_secret_arn
}

output "secret_arns" {
  value = module.secrets.secret_arns
}

output "nat_public_ips" {
  value = module.network.nat_public_ips
}

output "origin_mtls_mode" {
  value = module.alb.origin_mtls_mode
}

output "alerts_topic_arn" {
  value = module.monitoring.alerts_topic_arn
}
