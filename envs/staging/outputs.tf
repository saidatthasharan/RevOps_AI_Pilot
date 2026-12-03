output "alb_dns_name" {
  description = "Point the proxied (orange cloud) Cloudflare CNAME for domain_name here."
  value       = module.stack.alb_dns_name
}

output "certificate_validation_records" {
  description = "Add as DNS-only (grey cloud) CNAMEs in Cloudflare."
  value       = module.stack.certificate_validation_records
}

output "ecr_repository_url" {
  value = module.stack.ecr_repository_url
}

output "ecs_cluster_name" {
  value = module.stack.ecs_cluster_name
}

output "ecs_service_name" {
  value = module.stack.ecs_service_name
}

output "migration_task_definition_family" {
  value = module.stack.migration_task_definition_family
}

output "app_subnet_ids" {
  value = module.stack.app_subnet_ids
}

output "app_security_group_id" {
  value = module.stack.app_security_group_id
}

output "db_endpoint" {
  value = module.stack.db_endpoint
}

output "db_master_user_secret_arn" {
  value = module.stack.db_master_user_secret_arn
}

output "secret_arns" {
  value = module.stack.secret_arns
}

output "nat_public_ips" {
  value = module.stack.nat_public_ips
}

output "origin_mtls_mode" {
  value = module.stack.origin_mtls_mode
}
