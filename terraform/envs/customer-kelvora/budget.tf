# The E1 stop of ADR 0032 Decision 11: a $20 monthly budget, filtered by the
# cost allocation tag engagement=e1, alerting at 80% and 100% of actual spend.
# It alerts and stops nothing; the stop is the 17.6 ledger. The address comes
# from TF_VAR_alert_email and is never in the repository.
#
# UNVERIFIED: the budget sees only spend that carries the tag, and a tag counts
# in Cost Explorer and Budgets only after the owner activates `engagement` as a
# cost allocation tag in Billing (owner step, README). Activation is not
# retroactive.
#
# Budgets is a global service (a billing resource, not tied to a Region).
resource "aws_budgets_budget" "e1" {
  name         = "cerberus-kelvora-e1"
  budget_type  = "COST"
  limit_amount = "20"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:engagement$e1"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}
