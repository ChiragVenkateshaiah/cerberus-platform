# The rules fraud API of ADR 0032 Decision 7: one Lambda function behind an HTTP
# API with IAM (SigV4) authorisation, so nothing is public. The code is the rules
# scorer of 18.7 (transform/rtr/fraud_api), packaged by `make fraud-package` into
# .build/package/ (handler.py, rules.py, snapshot.json.gz). Run that first: a plan
# or apply without the directory fails. No provisioned or reserved concurrency, no
# layer, no KMS key: $0 idle. The one environment variable, COLD_NONCE, is read by no
# code; the k6 cold run changes it to force a cold start.

locals {
  function_name = "cerberus-kelvora-fraud-api"
}

data "archive_file" "fraud_api" {
  type        = "zip"
  source_dir  = "${path.module}/.build/package"
  output_path = "${path.module}/.build/fraud_api.zip"
  excludes    = ["__pycache__"]
}

# The log groups are managed here, so the function does not auto-create one and
# none survives a destroy. The API access log group sits under the same
# /aws/lambda/cerberus-kelvora-* prefix as ADR 0032 Decision 5 names, so the one
# E1 policy covers both.
resource "aws_cloudwatch_log_group" "fraud_api" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "fraud_api_access" {
  name              = "/aws/lambda/${local.function_name}-access"
  retention_in_days = 7
}

resource "aws_iam_role" "fraud_api" {
  name = local.function_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "lambda.amazonaws.com" }
        Action    = "sts:AssumeRole"
      }
    ]
  })
}

# Logs write, on this function's own group only.
resource "aws_iam_role_policy" "fraud_api_logs" {
  name = "${local.function_name}-logs"
  role = aws_iam_role.fraud_api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "WriteOwnLogs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.fraud_api.arn}:*"
      }
    ]
  })
}

resource "aws_lambda_function" "fraud_api" {
  function_name = local.function_name
  role          = aws_iam_role.fraud_api.arn

  runtime       = "python3.12"
  architectures = ["arm64"]
  # 128 MB. Raising it to 256 is a one-line change, made only if the warm server p99
  # misses 50 ms (plan 18.7, owner answer 2); report both sizes.
  memory_size = 128
  handler     = "handler.handler"

  filename         = data.archive_file.fraud_api.output_path
  source_code_hash = data.archive_file.fraud_api.output_base64sha256

  # COLD_NONCE is read by no code. The k6 cold run changes it with
  # update-function-configuration to force a new execution environment, so the
  # changes are outside Terraform.
  environment {
    variables = {
      COLD_NONCE = var.cold_nonce
    }
  }

  lifecycle {
    ignore_changes = [environment]
  }

  depends_on = [
    aws_cloudwatch_log_group.fraud_api,
    aws_iam_role_policy.fraud_api_logs,
  ]
}

resource "aws_apigatewayv2_api" "fraud" {
  name          = local.function_name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "fraud" {
  api_id                 = aws_apigatewayv2_api.fraud.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.fraud_api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "score" {
  api_id             = aws_apigatewayv2_api.fraud.id
  route_key          = "POST /score"
  authorization_type = "AWS_IAM"
  target             = "integrations/${aws_apigatewayv2_integration.fraud.id}"
}

# The one stage is $default. Throttle 100 requests a second, burst 200
# (ADR 0032 Decision 7). The access log holds no client IP.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.fraud.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = 100
    throttling_burst_limit = 200
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.fraud_api_access.arn
    format = jsonencode({
      requestId           = "$context.requestId"
      requestTime         = "$context.requestTime"
      routeKey            = "$context.routeKey"
      status              = "$context.status"
      responseLatency     = "$context.responseLatency"
      integrationLatency  = "$context.integrationLatency"
      integrationStatus   = "$context.integrationStatus"
      integrationErrorMsg = "$context.integrationErrorMessage"
    })
  }
}

# API Gateway may invoke the function for this one route only.
resource "aws_lambda_permission" "api_score" {
  statement_id  = "AllowInvokeFromScoreRoute"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fraud_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.fraud.execution_arn}/*/POST/score"
}

# Alarms with no actions: they show on the CloudWatch console and in
# DescribeAlarms, and notify nobody (no SNS topic, so $0).
resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  alarm_name          = "${local.function_name}-lambda-errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.fraud_api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
}

# UNVERIFIED: that an HTTP API reports 5xx under the ApiId + Stage dimensions
# for the $default stage. Check with list-metrics after the first apply.
resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${local.function_name}-api-5xx"
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = aws_apigatewayv2_api.fraud.id, Stage = aws_apigatewayv2_stage.default.name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
}
