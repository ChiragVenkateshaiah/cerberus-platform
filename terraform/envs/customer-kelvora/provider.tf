# One provider, no alias, one literal Region (ADR 0032 Decision 5; owner answer
# 2026-12-05). A second Region would need a second provider block, and the
# offline test and orchestration/customer_plan_check.py both refuse that.
# No `profile`: export AWS_PROFILE=cerberus-admin before running terraform.
#
# default_tags reach every taggable resource, so the teardown proof can ask the
# tagging API for engagement=e1 and expect nothing. Project is required: the
# cerberus-admin grants carry aws:RequestTag / aws:ResourceTag conditions on it.
provider "aws" {
  region = "ca-central-1"

  default_tags {
    tags = {
      Project    = "cerberus-platform"
      Stack      = "customer-kelvora"
      engagement = "e1"
    }
  }
}
