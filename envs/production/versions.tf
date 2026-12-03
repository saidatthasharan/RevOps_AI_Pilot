terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.72"
    }
  }

  # Partial configuration: bucket/key/region come from backend.hcl (see backend.hcl.example).
  # State is encrypted at rest and locked with S3 native lockfiles. No secret values are stored in it.
  backend "s3" {}
}

provider "aws" {
  region              = var.aws_region
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project     = "revpilot"
      Environment = var.environment
      ManagedBy   = "terraform"
      Repository  = "revpilot-infra"
    }
  }
}
