terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 6.0, < 7.0" }
  }
}

variable "name" {
  description = "Environment prefix; secrets are created as <name>/<secret>."
  type        = string
}

variable "kms_key_arn" {
  type = string
}

variable "secret_names" {
  description = "Secret containers to create. Values are NEVER set by Terraform; operators load them out of band (see docs/runbook.md)."
  type        = list(string)
}

variable "recovery_window_in_days" {
  type    = number
  default = 30
}

# Only the secret "container" is managed here. No aws_secretsmanager_secret_version resources exist
# in this repository, so no secret value can ever be written into Terraform state or Git.
resource "aws_secretsmanager_secret" "this" {
  #checkov:skip=CKV2_AWS_57:Third-party keys (Clerk, Jira, Gemini) cannot be auto-rotated by AWS; manual rotation is in docs/runbook.md.
  for_each                = toset(var.secret_names)
  name                    = "${var.name}/${each.key}"
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = var.recovery_window_in_days
}

output "secret_arns" {
  description = "Map of secret short name => ARN."
  value       = { for k, s in aws_secretsmanager_secret.this : k => s.arn }
}
