#!/usr/bin/env bash
# Release stage: run database migrations as a one-off ECS task using the NEW image, before the
# service is switched to it. Exits non-zero (and the deploy stops) if the migration fails.
# Usage (from envs/<env>, after `terraform init`): ../../scripts/run-migration.sh <env> <git-sha>
# Needs AWS credentials for that environment (CI apply role). Not run during this review.
set -euo pipefail

ENVIRONMENT="${1:?environment}"
IMAGE_TAG="${2:?git sha}"
[[ "$IMAGE_TAG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "image tag must be a git sha" >&2; exit 1; }

CLUSTER=$(terraform output -raw ecs_cluster_name)
FAMILY=$(terraform output -raw migration_task_definition_family)
REPO=$(terraform output -raw ecr_repository_url)
SUBNETS=$(terraform output -json app_subnet_ids | jq -r 'join(",")')
SG=$(terraform output -raw app_security_group_id)

# Copy the current migration task definition, swap in the new image, register a new revision.
aws ecs describe-task-definition --task-definition "$FAMILY" --query taskDefinition --output json \
  | jq --arg img "$REPO:$IMAGE_TAG" '.containerDefinitions[0].image = $img
      | {family, taskRoleArn, executionRoleArn, networkMode, containerDefinitions, requiresCompatibilities, cpu, memory, runtimePlatform}' \
  > /tmp/migrate-td.json
TD_ARN=$(aws ecs register-task-definition --cli-input-json file:///tmp/migrate-td.json --query taskDefinition.taskDefinitionArn --output text)

TASK_ARN=$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$TD_ARN" \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=DISABLED}" \
  --started-by "migration-$IMAGE_TAG" --query 'tasks[0].taskArn' --output text)

echo "Migration task: $TASK_ARN ($ENVIRONMENT)"
aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$TASK_ARN"
EXIT_CODE=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$TASK_ARN" --query 'tasks[0].containers[0].exitCode' --output text)
echo "Migration exit code: $EXIT_CODE"
[[ "$EXIT_CODE" == "0" ]]
