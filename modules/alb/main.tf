terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 6.0, < 7.0" }
  }
}

variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "alb_sg_id" {
  type = string
}

variable "domain_name" {
  description = "Public hostname served by this environment, e.g. app.example.com."
  type        = string
}

variable "app_port" {
  type    = number
  default = 8080
}

variable "health_check_path" {
  description = "ALB target health check. /api/healthz exists today; /api/readyz (checks the DB) is recommended once added to the app."
  type        = string
  default     = "/api/healthz"
}

variable "deletion_protection" {
  type    = bool
  default = true
}

variable "wait_for_certificate_validation" {
  description = "Set true only after the ACM validation CNAMEs have been added in Cloudflare; otherwise apply would wait for validation."
  type        = bool
  default     = false
}

variable "access_log_retention_days" {
  type    = number
  default = 90
}

variable "idle_timeout" {
  description = "Seconds. Gemini and Jira calls run inside requests, so keep this above the slowest expected request."
  type        = number
  default     = 120
}

variable "origin_mtls_enabled" {
  description = "Require Cloudflare to present a RevPilot-owned client certificate (Authenticated Origin Pulls) before the ALB accepts a TLS connection."
  type        = bool
  default     = true
}

variable "origin_mtls_ca_bundle_pem" {
  description = "PEM bundle of the RevPilot origin-pull CA certificate(s). Public certificates only, never a private key. During CA rotation it holds both old and new CA."
  type        = string
  default     = ""
}

variable "origin_client_cert_not_after" {
  description = "Expiry (RFC 3339) of the client certificate uploaded to Cloudflare. Every plan warns when it is within 30 days. Null = not yet issued."
  type        = string
  default     = null
}

variable "origin_ca_not_after" {
  description = "Expiry (RFC 3339) of the origin-pull CA certificate. Every plan warns when it is within 90 days."
  type        = string
  default     = null
}

data "aws_elb_service_account" "this" {}
data "aws_caller_identity" "current" {}

# ---------- Access logs (ALB log delivery supports SSE-S3 only, not KMS) ----------
resource "aws_s3_bucket" "logs" {
  #checkov:skip=CKV_AWS_145:ALB access-log delivery supports only SSE-S3, not KMS.
  #checkov:skip=CKV_AWS_18:This IS the log bucket; logging it would recurse. CloudTrail covers API access.
  #checkov:skip=CKV_AWS_144:Cross-region replication of access logs is not worth the cost at this stage.
  #checkov:skip=CKV2_AWS_62:No consumer for object-created events.
  bucket_prefix = "${var.name}-alb-logs-"
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "logs" {
  bucket                  = aws_s3_bucket.logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    id     = "expire-access-logs"
    status = "Enabled"
    filter {}
    expiration {
      days = var.access_log_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 7
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

data "aws_iam_policy_document" "logs" {
  statement {
    sid     = "AlbLogDelivery"
    actions = ["s3:PutObject"]
    resources = [
      "${aws_s3_bucket.logs.arn}/alb/AWSLogs/${data.aws_caller_identity.current.account_id}/*",
      "${aws_s3_bucket.logs.arn}/conn/AWSLogs/${data.aws_caller_identity.current.account_id}/*",
    ]
    principals {
      type        = "AWS"
      identifiers = [data.aws_elb_service_account.this.arn]
    }
  }
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.logs.arn,
      "${aws_s3_bucket.logs.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "logs" {
  bucket     = aws_s3_bucket.logs.id
  policy     = data.aws_iam_policy_document.logs.json
  depends_on = [aws_s3_bucket_public_access_block.logs]
}

# ---------- Certificate (DNS validation records are added manually in Cloudflare) ----------
resource "aws_acm_certificate" "this" {
  domain_name       = var.domain_name
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_acm_certificate_validation" "this" {
  count                   = var.wait_for_certificate_validation ? 1 : 0
  certificate_arn         = aws_acm_certificate.this.arn
  validation_record_fqdns = [for o in aws_acm_certificate.this.domain_validation_options : o.resource_record_name]
}

# ---------- Load balancer ----------
resource "aws_lb" "this" {
  #checkov:skip=CKV2_AWS_28:Edge WAF is Cloudflare; ALB only accepts Cloudflare IPs. AWS WAF is an optional add-on (docs/decisions.md).
  #checkov:skip=CKV_AWS_150:Deletion protection is a variable: on in production, off in staging.
  name                       = substr("${var.name}-alb", 0, 32)
  load_balancer_type         = "application"
  internal                   = false
  security_groups            = [var.alb_sg_id]
  subnets                    = var.public_subnet_ids
  drop_invalid_header_fields = true
  enable_deletion_protection = var.deletion_protection
  idle_timeout               = var.idle_timeout

  access_logs {
    bucket  = aws_s3_bucket.logs.id
    prefix  = "alb"
    enabled = true
  }

  # Connection logs record every TLS handshake, including rejected client certificates (mTLS failures).
  connection_logs {
    bucket  = aws_s3_bucket.logs.id
    prefix  = "conn"
    enabled = true
  }

  depends_on = [aws_s3_bucket_policy.logs]
}

resource "aws_lb_target_group" "app" {
  #checkov:skip=CKV_AWS_378:TLS terminates at the ALB; ALB-to-task traffic stays inside private subnets. End-to-end TLS is an option in docs/decisions.md.
  name                 = substr("${var.name}-app", 0, 32)
  port                 = var.app_port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 30

  health_check {
    path                = var.health_check_path
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

# ---------- Origin authentication: Cloudflare Authenticated Origin Pulls -> ALB mutual TLS ----------
# The ALB trusts ONLY RevPilot's own origin-pull CA. Cloudflare presents a client certificate signed by
# that CA (configured in Cloudflare, outside Terraform). Any TLS client without it, including other
# Cloudflare customers' traffic and direct hits on the ALB, is rejected during the TLS handshake.
resource "aws_s3_bucket" "trust" {
  #checkov:skip=CKV_AWS_18:Holds one public CA certificate; access logging not needed.
  #checkov:skip=CKV_AWS_144:Cross-region replication not needed for a public CA certificate.
  #checkov:skip=CKV2_AWS_62:No consumer for object-created events.
  #checkov:skip=CKV_AWS_145:Contents are public CA certificates; SSE-S3 is sufficient.
  count         = var.origin_mtls_enabled ? 1 : 0
  bucket_prefix = "${var.name}-origin-ca-"
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "trust" {
  count                   = var.origin_mtls_enabled ? 1 : 0
  bucket                  = aws_s3_bucket.trust[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "trust" {
  count  = var.origin_mtls_enabled ? 1 : 0
  bucket = aws_s3_bucket.trust[0].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_versioning" "trust" {
  count  = var.origin_mtls_enabled ? 1 : 0
  bucket = aws_s3_bucket.trust[0].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "trust" {
  count  = var.origin_mtls_enabled ? 1 : 0
  bucket = aws_s3_bucket.trust[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "trust" {
  count  = var.origin_mtls_enabled ? 1 : 0
  bucket = aws_s3_bucket.trust[0].id
  rule {
    id     = "tidy-old-bundles"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 365
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

data "aws_iam_policy_document" "trust" {
  count = var.origin_mtls_enabled ? 1 : 0
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.trust[0].arn, "${aws_s3_bucket.trust[0].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "trust" {
  count      = var.origin_mtls_enabled ? 1 : 0
  bucket     = aws_s3_bucket.trust[0].id
  policy     = data.aws_iam_policy_document.trust[0].json
  depends_on = [aws_s3_bucket_public_access_block.trust]
}

resource "aws_s3_object" "ca_bundle" {
  count        = var.origin_mtls_enabled ? 1 : 0
  bucket       = aws_s3_bucket.trust[0].id
  key          = "origin-pull-ca-bundle.pem"
  content      = var.origin_mtls_ca_bundle_pem
  content_type = "application/x-pem-file"
  depends_on   = [aws_s3_bucket_versioning.trust]

  lifecycle {
    precondition {
      condition     = can(regex("-----BEGIN CERTIFICATE-----", var.origin_mtls_ca_bundle_pem)) && !can(regex("PRIVATE KEY", var.origin_mtls_ca_bundle_pem))
      error_message = "origin_mtls_ca_bundle_pem must contain the origin-pull CA certificate (PEM) and must never contain a private key. See docs/origin-authentication.md."
    }
  }
}

resource "aws_lb_trust_store" "origin" {
  count                                    = var.origin_mtls_enabled ? 1 : 0
  name                                     = substr("${var.name}-origin", 0, 32)
  ca_certificates_bundle_s3_bucket         = aws_s3_bucket.trust[0].id
  ca_certificates_bundle_s3_key            = aws_s3_object.ca_bundle[0].key
  ca_certificates_bundle_s3_object_version = aws_s3_object.ca_bundle[0].version_id
}

check "origin_client_certificate_expiry" {
  assert {
    condition     = var.origin_client_cert_not_after == null || timecmp(var.origin_client_cert_not_after, timeadd(plantimestamp(), "720h")) > 0
    error_message = "The Cloudflare origin-pull client certificate expires within 30 days. Rotate it now (docs/origin-authentication.md)."
  }
}

check "origin_ca_expiry" {
  assert {
    condition     = var.origin_ca_not_after == null || timecmp(var.origin_ca_not_after, timeadd(plantimestamp(), "2160h")) > 0
    error_message = "The origin-pull CA certificate expires within 90 days. Start CA rotation (docs/origin-authentication.md)."
  }
}

# HTTPS only. There is no port-80 listener: Cloudflare redirects HTTP to HTTPS at the edge.
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.wait_for_certificate_validation ? aws_acm_certificate_validation.this[0].certificate_arn : aws_acm_certificate.this.arn

  # "verify": the ALB rejects any TLS connection that does not present a client certificate chaining
  # to the trust store. Expired client certificates are rejected too.
  dynamic "mutual_authentication" {
    for_each = var.origin_mtls_enabled ? [1] : []
    content {
      mode                             = "verify"
      trust_store_arn                  = aws_lb_trust_store.origin[0].arn
      ignore_client_certificate_expiry = false
    }
  }

  # Requests for any other Host header (e.g. scanners hitting the raw ALB name) get a 404.
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "app" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10

  condition {
    host_header {
      values = [var.domain_name]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}

output "alb_arn" {
  value = aws_lb.this.arn
}

output "alb_arn_suffix" {
  value = aws_lb.this.arn_suffix
}

output "alb_dns_name" {
  description = "Target for the proxied CNAME record in Cloudflare."
  value       = aws_lb.this.dns_name
}

output "target_group_arn" {
  value = aws_lb_target_group.app.arn
  # ECS can only register targets once the group is attached to a listener rule.
  depends_on = [aws_lb_listener_rule.app]
}

output "target_group_arn_suffix" {
  value = aws_lb_target_group.app.arn_suffix
}

output "certificate_arn" {
  value = aws_acm_certificate.this.arn
}

output "origin_mtls_mode" {
  value = var.origin_mtls_enabled ? "verify" : "off"
}

output "listener_arn" {
  value = aws_lb_listener.https.arn
}

output "certificate_validation_records" {
  description = "Add these as DNS-only (grey cloud) CNAME records in Cloudflare so ACM can issue the certificate."
  value = [for o in aws_acm_certificate.this.domain_validation_options : {
    name  = o.resource_record_name
    type  = o.resource_record_type
    value = o.resource_record_value
  }]
}
