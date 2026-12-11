resource "aws_cloudwatch_log_group" "app" {
  name              = "/aws/eks/${local.name_prefix}/application"
  retention_in_days = 30
  kms_key_id        = aws_kms_key.platform.arn
}

# Metric Filter & Alarm on Structured JSON Application Errors
resource "aws_cloudwatch_log_metric_filter" "app_errors" {
  name           = "${local.name_prefix}-error-count"
  pattern        = "{ $.level = \"error\" }"
  log_group_name = aws_cloudwatch_log_group.app.name

  metric_transformation {
    name          = "ApplicationErrorCount"
    namespace     = "PaymentsAPI/${var.environment}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "high_app_errors" {
  alarm_name          = "${local.name_prefix}-high-error-rate"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  metric_name         = "ApplicationErrorCount"
  namespace           = "PaymentsAPI/${var.environment}"
  period              = 300
  statistic           = "Sum"
  threshold           = 25
  alarm_description   = "Triggers when payments-api logs more than 25 errors over 10 minutes."
  treat_missing_data  = "notBreaching"
}
