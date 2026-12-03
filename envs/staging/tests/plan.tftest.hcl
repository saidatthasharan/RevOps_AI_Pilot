# Offline plan of the whole STAGING environment against a mocked AWS provider.
# No credentials, no network calls to AWS, nothing is created. Run: terraform test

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
  image_tag                 = "0123abc"
  origin_mtls_ca_bundle_pem = "-----BEGIN CERTIFICATE-----\nTESTONLY\n-----END CERTIFICATE-----\n"
}

run "staging_plans_when_gates_confirmed" {
  command = plan
  variables {
    staging_access_control_confirmed      = true
    staging_no_live_credentials_confirmed = true
  }
  assert {
    condition     = length(module.stack.secret_arns) == 9
    error_message = "Staging should create 9 secret containers (8 app + 1 migration) with Gemini disabled."
  }
  assert {
    condition     = module.stack.origin_mtls_mode == "verify"
    error_message = "Origin mTLS must be in verify mode."
  }
}

run "staging_infrastructure_only_needs_no_app_gates" {
  command = plan
  variables {
    desired_count   = 0
    autoscaling_min = 0
  }
}

run "staging_blocked_without_access_control_and_sandbox_credentials" {
  command         = plan
  expect_failures = [terraform_data.deployment_gates]
}

run "staging_rejects_customer_data" {
  command = plan
  variables {
    data_classification                   = "customer"
    staging_access_control_confirmed      = true
    staging_no_live_credentials_confirmed = true
  }
  expect_failures = [terraform_data.deployment_gates]
}

run "app_tasks_require_origin_authentication" {
  command = plan
  variables {
    origin_mtls_enabled                   = false
    staging_access_control_confirmed      = true
    staging_no_live_credentials_confirmed = true
  }
  expect_failures = [terraform_data.deployment_gates]
}

run "image_tag_latest_is_rejected" {
  command = plan
  variables {
    image_tag                             = "latest"
    staging_access_control_confirmed      = true
    staging_no_live_credentials_confirmed = true
  }
  expect_failures = [var.image_tag]
}
