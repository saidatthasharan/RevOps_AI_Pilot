# Offline security assertions against a mocked AWS provider (no credentials, nothing created).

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
  origin_ingress_ipv4_cidrs = ["173.245.48.0/20", "103.21.244.0/22"]
  origin_ingress_ipv6_cidrs = ["2400:cb00::/32"]
}

run "only_edge_reaches_alb_and_only_app_reaches_db" {
  command = plan

  assert {
    condition     = alltrue([for r in aws_vpc_security_group_ingress_rule.alb_https_v4 : r.from_port == 443 && r.to_port == 443 && r.cidr_ipv4 != "0.0.0.0/0"])
    error_message = "ALB ingress must be HTTPS only and never open to 0.0.0.0/0."
  }
  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.alb_https_v4) == 2 && length(aws_vpc_security_group_ingress_rule.alb_https_v6) == 1
    error_message = "ALB ingress rules must match exactly the approved edge ranges."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.db_from_app.from_port == 5432 && aws_vpc_security_group_ingress_rule.db_from_app.cidr_ipv4 == null
    error_message = "Database ingress must be PostgreSQL from the app security group only (no CIDR rule)."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.app_from_alb.cidr_ipv4 == null
    error_message = "App tasks must only accept traffic from the ALB security group."
  }
}

run "open_internet_origin_is_detectable" {
  command = plan
  variables {
    origin_ingress_ipv4_cidrs = ["0.0.0.0/0"]
  }
  assert {
    condition     = anytrue([for r in aws_vpc_security_group_ingress_rule.alb_https_v4 : r.cidr_ipv4 == "0.0.0.0/0"])
    error_message = "Sanity check of the test itself: a 0.0.0.0/0 rule should be visible in the plan."
  }
}
