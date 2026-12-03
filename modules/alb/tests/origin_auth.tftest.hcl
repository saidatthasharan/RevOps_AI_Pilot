# Offline origin-authentication assertions against a mocked AWS provider (no credentials, nothing created).

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "111111111111" }
  }
  mock_data "aws_region" {
    defaults = { region = "ap-south-1" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["ap-south-1a", "ap-south-1b", "ap-south-1c"] }
  }
  mock_data "aws_elb_service_account" {
    defaults = { arn = "arn:aws:iam::718504428378:root" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:ap-south-1:111111111111:key/00000000-0000-0000-0000-000000000000" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = {
      arn            = "arn:aws:ecr:ap-south-1:111111111111:repository/revpilot/app"
      repository_url = "111111111111.dkr.ecr.ap-south-1.amazonaws.com/revpilot/app"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = { arn = "arn:aws:secretsmanager:ap-south-1:111111111111:secret:mock-AbCdEf" }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:ap-south-1:111111111111:secret:rds-mock", kms_key_id = "k", secret_status = "active" }]
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-south-1:111111111111:log-group:mock" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111111111111:role/mock" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:ap-south-1:111111111111:task-definition/mock:1" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-south-1:111111111111:mock" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-south-1:111111111111:targetgroup/mock/0123456789abcdef" }
  }
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-south-1:111111111111:loadbalancer/app/mock/0123456789abcdef" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock-bucket" }
  }
  mock_resource "aws_acm_certificate" {
    defaults = { arn = "arn:aws:acm:ap-south-1:111111111111:certificate/mock" }
  }
}
variables {
  name                      = "revpilot-test"
  vpc_id                    = "vpc-test"
  public_subnet_ids         = ["subnet-a", "subnet-b"]
  alb_sg_id                 = "sg-alb"
  domain_name               = "staging.example.com"
  origin_mtls_ca_bundle_pem = "-----BEGIN CERTIFICATE-----\nTESTONLY\n-----END CERTIFICATE-----\n"
}

run "listener_requires_cloudflare_client_certificate" {
  command = plan

  assert {
    condition     = one(aws_lb_listener.https.mutual_authentication).mode == "verify"
    error_message = "HTTPS listener must verify client certificates (origin mTLS)."
  }
  assert {
    condition     = one(aws_lb_listener.https.mutual_authentication).ignore_client_certificate_expiry == false
    error_message = "Expired origin-pull client certificates must be rejected."
  }
  assert {
    condition     = length(aws_lb_trust_store.origin) == 1 && aws_s3_object.ca_bundle[0].content == var.origin_mtls_ca_bundle_pem
    error_message = "The trust store must be built from the RevPilot origin-pull CA bundle only."
  }
  assert {
    condition     = one(aws_lb.this.connection_logs).enabled == true && one(aws_lb.this.access_logs).enabled == true
    error_message = "Connection logs (mTLS handshake results) and access logs must be on."
  }
  assert {
    condition     = one(aws_lb_listener.https.default_action).type == "fixed-response"
    error_message = "Unknown Host headers must get a fixed 404, not reach the app."
  }
  assert {
    condition     = aws_lb_listener.https.protocol == "HTTPS" && aws_lb_listener.https.port == 443
    error_message = "Only an HTTPS listener on 443 may exist."
  }
}

run "missing_ca_bundle_is_refused" {
  command = plan
  variables {
    origin_mtls_ca_bundle_pem = ""
  }
  expect_failures = [aws_s3_object.ca_bundle]
}

run "private_key_in_bundle_is_refused" {
  command = plan
  variables {
    origin_mtls_ca_bundle_pem = "-----BEGIN CERTIFICATE-----\nTESTONLY\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nTESTONLY\n-----END PRIVATE KEY-----\n"
  }
  expect_failures = [aws_s3_object.ca_bundle]
}

run "client_certificate_near_expiry_warns" {
  command = plan
  variables {
    origin_client_cert_not_after = "2026-01-01T00:00:00Z"
  }
  expect_failures = [check.origin_client_certificate_expiry]
}
