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
  name               = "revpilot-test"
  kms_key_arn        = "arn:aws:kms:ap-south-1:111111111111:key/test"
  ecr_repository_arn = "arn:aws:ecr:ap-south-1:111111111111:repository/revpilot/app-test"
  ecr_repository_url = "111111111111.dkr.ecr.ap-south-1.amazonaws.com/revpilot/app-test"
  image_tag          = "0123abcd"
  app_subnet_ids     = ["subnet-a", "subnet-b"]
  app_sg_id          = "sg-app"
  target_group_arn   = "arn:aws:elasticloadbalancing:ap-south-1:111111111111:targetgroup/t/1"
  environment        = { NODE_ENV = "production" }
  secrets            = { SESSION_SECRET = "arn:aws:secretsmanager:ap-south-1:111111111111:secret:revpilot-test/session-secret-AbCdEf" }
}

run "tasks_private_secrets_by_reference_and_safe_deploys" {
  command = plan

  assert {
    condition     = one(aws_ecs_service.app.network_configuration).assign_public_ip == false
    error_message = "Tasks must not get public IPs."
  }
  assert {
    condition     = one(aws_ecs_service.app.deployment_circuit_breaker).rollback == true && aws_ecs_service.app.deployment_minimum_healthy_percent == 100
    error_message = "Deploys must be rolling with automatic rollback."
  }
  assert {
    condition     = aws_ecs_service.app.enable_execute_command == false
    error_message = "ECS Exec (shell into containers) must be off by default."
  }
  assert {
    condition     = jsondecode(aws_ecs_task_definition.app.container_definitions)[0].image == "${var.ecr_repository_url}:0123abcd"
    error_message = "Image must be pinned to the Git SHA tag."
  }
  assert {
    condition     = jsondecode(aws_ecs_task_definition.app.container_definitions)[0].secrets[0].valueFrom == var.secrets.SESSION_SECRET
    error_message = "Secrets must be injected by ARN reference, never as plain values."
  }
  assert {
    condition     = !strcontains(aws_ecs_task_definition.app.container_definitions, "SESSION_SECRET\",\"value\"")
    error_message = "A secret must never appear as a plain environment value."
  }
}

run "latest_tag_is_rejected" {
  command = plan
  variables {
    image_tag = "latest"
  }
  expect_failures = [var.image_tag]
}
