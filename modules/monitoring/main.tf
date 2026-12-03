terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 6.0, < 7.0" }
  }
}

variable "name" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "alert_emails" {
  description = "Email addresses for alarms and budget alerts. Each must confirm the SNS subscription email."
  type        = list(string)
}

variable "alb_arn_suffix" {
  type = string
}

variable "target_group_arn_suffix" {
  type = string
}

variable "certificate_arn" {
  description = "ACM certificate on the ALB; alarm if it is not renewed in time."
  type        = string
}

variable "ecs_cluster_name" {
  type = string
}

variable "ecs_service_name" {
  type = string
}

variable "min_running_tasks" {
  type    = number
  default = 1
}

variable "db_instance_identifier" {
  type = string
}

variable "db_max_connections_alarm" {
  description = "Alarm when DB connections exceed this. App pool = 10 per task; size to roughly 80% of max_connections."
  type        = number
  default     = 60
}

variable "db_free_storage_bytes_alarm" {
  type    = number
  default = 5368709120 # 5 GiB
}

variable "db_freeable_memory_bytes_alarm" {
  type    = number
  default = 104857600 # 100 MiB
}

variable "p95_latency_seconds_alarm" {
  type    = number
  default = 2
}

variable "monthly_budget_usd" {
  type = number
}

variable "budget_tag_filter" {
  description = "Optional cost-allocation tag filter, e.g. \"user:Environment$production\". The tag must first be activated in Billing > Cost allocation tags. Empty = whole account."
  type        = string
  default     = ""
}

data "aws_caller_identity" "current" {}

resource "aws_sns_topic" "alerts" {
  name              = "${var.name}-alerts"
  kms_master_key_id = var.kms_key_arn
}

data "aws_iam_policy_document" "alerts" {
  statement {
    sid       = "AllowCloudWatchAlarms"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.alerts.json
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

locals {
  alb_dims = { LoadBalancer = var.alb_arn_suffix }
  tg_dims  = { LoadBalancer = var.alb_arn_suffix, TargetGroup = var.target_group_arn_suffix }
  ecs_dims = { ClusterName = var.ecs_cluster_name, ServiceName = var.ecs_service_name }
  db_dims  = { DBInstanceIdentifier = var.db_instance_identifier }

  # name => settings. All alarms notify on ALARM and on recovery (OK).
  alarms = {
    "alb-5xx" = {
      description = "Load balancer returned 5xx (no healthy target, timeouts)."
      namespace   = "AWS/ApplicationELB", metric = "HTTPCode_ELB_5XX_Count", stat = "Sum"
      dims        = local.alb_dims, op = "GreaterThanThreshold", threshold = 10, periods = 1, missing = "notBreaching"
    }
    "target-5xx" = {
      description = "Application returned 5xx responses."
      namespace   = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum"
      dims        = local.tg_dims, op = "GreaterThanThreshold", threshold = 10, periods = 1, missing = "notBreaching"
    }
    "unhealthy-targets" = {
      description = "At least one task is failing ALB health checks."
      namespace   = "AWS/ApplicationELB", metric = "UnHealthyHostCount", stat = "Maximum"
      dims        = local.tg_dims, op = "GreaterThanThreshold", threshold = 0, periods = 3, missing = "notBreaching"
    }
    "client-tls-errors" = {
      description = "TLS handshakes failing at the ALB. Only Cloudflare can reach the ALB, so a rise usually means the Cloudflare origin-pull certificate is missing, expired or not trusted (origin mTLS)."
      namespace   = "AWS/ApplicationELB", metric = "ClientTLSNegotiationErrorCount", stat = "Sum"
      dims        = local.alb_dims, op = "GreaterThanThreshold", threshold = 20, periods = 1, missing = "notBreaching"
    }
    "ecs-cpu-high" = {
      description = "Service CPU above 85%."
      namespace   = "AWS/ECS", metric = "CPUUtilization", stat = "Average"
      dims        = local.ecs_dims, op = "GreaterThanThreshold", threshold = 85, periods = 3, missing = "notBreaching"
    }
    "ecs-memory-high" = {
      description = "Service memory above 85%."
      namespace   = "AWS/ECS", metric = "MemoryUtilization", stat = "Average"
      dims        = local.ecs_dims, op = "GreaterThanThreshold", threshold = 85, periods = 3, missing = "notBreaching"
    }
    "ecs-running-tasks-low" = {
      description = "Fewer tasks running than the minimum."
      namespace   = "ECS/ContainerInsights", metric = "RunningTaskCount", stat = "Minimum"
      dims        = local.ecs_dims, op = "LessThanThreshold", threshold = var.min_running_tasks, periods = 2, missing = "breaching"
    }
    "rds-cpu-high" = {
      description = "Database CPU above 80%."
      namespace   = "AWS/RDS", metric = "CPUUtilization", stat = "Average"
      dims        = local.db_dims, op = "GreaterThanThreshold", threshold = 80, periods = 3, missing = "notBreaching"
    }
    "rds-free-storage-low" = {
      description = "Database free storage low."
      namespace   = "AWS/RDS", metric = "FreeStorageSpace", stat = "Minimum"
      dims        = local.db_dims, op = "LessThanThreshold", threshold = var.db_free_storage_bytes_alarm, periods = 1, missing = "notBreaching"
    }
    "rds-freeable-memory-low" = {
      description = "Database freeable memory low."
      namespace   = "AWS/RDS", metric = "FreeableMemory", stat = "Minimum"
      dims        = local.db_dims, op = "LessThanThreshold", threshold = var.db_freeable_memory_bytes_alarm, periods = 3, missing = "notBreaching"
    }
    "rds-connections-high" = {
      description = "Database connections approaching the limit (pool exhaustion risk, audit H1)."
      namespace   = "AWS/RDS", metric = "DatabaseConnections", stat = "Maximum"
      dims        = local.db_dims, op = "GreaterThanThreshold", threshold = var.db_max_connections_alarm, periods = 2, missing = "notBreaching"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.stat
  dimensions          = each.value.dims
  period              = 300
  evaluation_periods  = each.value.periods
  comparison_operator = each.value.op
  threshold           = each.value.threshold
  treat_missing_data  = each.value.missing
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# Percentile statistics use extended_statistic, so this alarm is declared separately.
resource "aws_cloudwatch_metric_alarm" "latency_p95" {
  alarm_name          = "${var.name}-latency-p95"
  alarm_description   = "95th percentile response time above target."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  dimensions          = local.tg_dims
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.p95_latency_seconds_alarm
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# ACM renews DNS-validated certificates automatically, as long as the validation CNAME stays in Cloudflare.
# This alarm catches a failed renewal.
resource "aws_cloudwatch_metric_alarm" "certificate_expiry" {
  alarm_name          = "${var.name}-alb-certificate-expiry"
  alarm_description   = "ALB TLS certificate expires in under 30 days: ACM renewal is failing (check the validation CNAME in Cloudflare)."
  namespace           = "AWS/CertificateManager"
  metric_name         = "DaysToExpiry"
  statistic           = "Minimum"
  dimensions          = { CertificateArn = var.certificate_arn }
  period              = 86400
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = 30
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

resource "aws_budgets_budget" "monthly" {
  name         = "${var.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "cost_filter" {
    for_each = var.budget_tag_filter == "" ? [] : [var.budget_tag_filter]
    content {
      name   = "TagKeyValue"
      values = [cost_filter.value]
    }
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.alert_emails
  }
}

output "alerts_topic_arn" {
  value = aws_sns_topic.alerts.arn
}
