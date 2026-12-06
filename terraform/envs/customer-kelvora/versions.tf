terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    # Local only: zips .build/package (make fraud-package). It has no Region and makes no AWS call.
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.0"
    }
  }

  # Partial backend, on purpose: the state bucket's name contains the account
  # ID, and a committed file must not carry it. `make customer-plan` fills it
  # in through orchestration/customer_init.sh:
  #
  #   terraform init \
  #     -backend-config="bucket=cerberus-platform-tfstate-<account-id>" \
  #     -backend-config="key=envs/customer-kelvora/terraform.tfstate" \
  #     -backend-config="region=us-east-1" \
  #     -backend-config="dynamodb_table=cerberus-platform-tfstate-lock" \
  #     -backend-config="encrypt=true"
  #
  # The state bucket is in the one Region where it exists. This is the stated
  # residency limit of ADR 0032 Decision 5: the data is in Canada, the
  # Terraform state metadata is not. Human-run only (never CI). No `profile`:
  # export AWS_PROFILE=cerberus-admin before running terraform here.
  backend "s3" {}
}
