# One Lambda handles the whole availability story: the per-minute canary
# probe, Spot-interruption context capture, and DOWN/RECOVERED notifications.
# Splitting it into three functions would triple the IAM/wiring for a few
# hundred lines of stdlib Python that share state and helpers.

locals {
  site_url   = "https://${var.primary_domain}/"
  account_id = data.aws_caller_identity.current.account_id

  deliberate_causes = ["rightsize", "deploy", "instance-refresh", "capacity-change", "backup"]
}

data "aws_partition" "current" {}
data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

data "archive_file" "availability" {
  type        = "zip"
  source_file = "${path.module}/lambda/availability.py"
  output_path = "${path.module}/dist/availability.zip"
}

resource "aws_lambda_function" "availability" {
  function_name    = "${var.name_prefix}-availability"
  role             = aws_iam_role.availability.arn
  runtime          = "python3.13"
  architectures    = ["arm64"]
  handler          = "availability.handler"
  filename         = data.archive_file.availability.output_path
  source_code_hash = data.archive_file.availability.output_base64sha256
  memory_size      = 512 # CPU scales with memory; at 128 MB the probe's TLS handshake is throttled and LatencyMs measures the function
  timeout          = 60  # probe is 8s; the episode path makes about eight sequential history calls, each bounded at 8s

  # The schedule can invoke within seconds of creation; without this the
  # runtime auto-creates the log group first and Terraform's create conflicts.
  depends_on = [aws_cloudwatch_log_group.lambda]

  environment {
    variables = {
      SITE_URL                       = local.site_url
      CANARY_ENABLED                 = tostring(var.canary_enabled)
      LATENCY_METRIC_ENABLED         = tostring(var.latency_metric_enabled)
      PLANNED_CAUSES                 = join(",", var.planned_causes == null ? local.deliberate_causes : var.planned_causes)
      ASG_NAME                       = var.asg_name
      SNS_TOPIC_ARN                  = aws_sns_topic.alerts.arn
      STATE_PARAM                    = aws_ssm_parameter.state.name
      EPISODES_LOG_GROUP             = aws_cloudwatch_log_group.episodes.name
      EPISODES_LOG_STREAM            = aws_cloudwatch_log_stream.episodes.name
      CHANGES_LOG_STREAM             = aws_cloudwatch_log_stream.changes.name
      SPOT_INTERRUPTIONS_LOG_GROUP   = aws_cloudwatch_log_group.spot_interruptions.name
      SPOT_WARNINGS_LOG_STREAM       = aws_cloudwatch_log_stream.spot_warnings.name
      METRIC_NAMESPACE               = var.metric_namespace
      NAME_PREFIX                    = var.name_prefix
      CODEDEPLOY_APP_NAME            = try(var.codedeploy.app_name, "")
      CODEDEPLOY_DEPLOYMENT_GROUP    = try(var.codedeploy.deployment_group_name, "")
      LAST_RIGHTSIZE_PARAM           = try(var.markers.rightsize.name, "")
      LAST_HEALTH_WATCHDOG_PARAM     = try(var.markers.health_watchdog.name, "")
      LAST_BACKUP_SNAPSHOT_PARAM     = try(var.markers.backup_snapshot.name, "")
      REFRESH_REASON_PARAM           = try(var.markers.ami_refresh.name, "")
      DELIBERATE_DEPLOYMENT_CREATORS = join(",", try(var.codedeploy.deliberate_creators, []))
    }
  }

  tags = {
    Name = "${var.name_prefix}-availability"
  }
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${var.name_prefix}-availability"
  retention_in_days = 30

  tags = {
    Name = "${var.name_prefix}-availability-lambda"
  }
}

# Cross-conversation memory: one JSON doc holding the last Spot interruption
# (for cause attribution) and the open outage. Standard parameter = free.
# The Lambda owns the value after creation.
resource "aws_ssm_parameter" "state" {
  name  = "/${var.name_prefix}/availability/state"
  type  = "String"
  value = "{}"

  lifecycle {
    ignore_changes = [value]
  }

  tags = {
    Name = "${var.name_prefix}-availability-state"
  }
}

# One JSON line per completed outage episode (start, end, duration, cause,
# old/new instance). This is the long-term "what is Spot costing me" record;
# the saved Logs Insights queries aggregate it.
resource "aws_cloudwatch_log_group" "episodes" {
  name              = "/${var.name_prefix}/availability-episodes"
  retention_in_days = 365

  tags = {
    Name = "${var.name_prefix}-availability-episodes"
  }
}

# Pre-created so the Lambda only needs PutLogEvents (no token required since
# the 2023 CloudWatch Logs API change).
resource "aws_cloudwatch_log_stream" "episodes" {
  name           = "episodes"
  log_group_name = aws_cloudwatch_log_group.episodes.name
}

# One JSON line per completed deployment or instance refresh (see changes.tf),
# kept apart from the episodes so a change is recorded whether or not it
# caused downtime.
resource "aws_cloudwatch_log_stream" "changes" {
  name           = "changes"
  log_group_name = aws_cloudwatch_log_group.episodes.name
}

# --- schedule ------------------------------------------------------------------

# Runs every minute: the canary probe, or with canary_enabled = false the
# heartbeat backfill that writes the zero a silent publisher cannot.
resource "aws_cloudwatch_event_rule" "schedule" {
  name                = "${var.name_prefix}-availability-schedule"
  description         = var.canary_enabled ? "Per-minute end-to-end probe of the site." : "Per-minute backfill of the SiteUp heartbeat."
  schedule_expression = "rate(1 minute)"
  # Asleep env: nothing scheduled. The alarm goes to (suppressed) ALARM via
  # treat_missing_data = breaching, which is what makes the wake path honest:
  # re-enabling the schedule drives ALARM -> OK and one RECOVERED email once
  # the site actually serves again.
  state = var.active ? "ENABLED" : "DISABLED"

  tags = {
    Name = "${var.name_prefix}-availability-schedule"
  }
}

resource "aws_cloudwatch_event_target" "schedule" {
  rule      = aws_cloudwatch_event_rule.schedule.name
  target_id = "availability-lambda"
  arn       = aws_lambda_function.availability.arn
}

resource "aws_lambda_permission" "schedule" {
  statement_id  = "AllowSchedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.availability.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.schedule.arn
}

moved {
  from = aws_cloudwatch_event_rule.canary[0]
  to   = aws_cloudwatch_event_rule.schedule
}

moved {
  from = aws_cloudwatch_event_target.canary[0]
  to   = aws_cloudwatch_event_target.schedule
}

moved {
  from = aws_lambda_permission.canary[0]
  to   = aws_lambda_permission.schedule
}

# --- IAM -------------------------------------------------------------------------

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "availability" {
  name               = "${var.name_prefix}-availability"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json

  tags = {
    Name = "${var.name_prefix}-availability"
  }
}

data "aws_iam_policy_document" "availability" {
  statement {
    sid     = "OwnLogs"
    effect  = "Allow"
    actions = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = [
      "${aws_cloudwatch_log_group.lambda.arn}:*",
    ]
  }

  statement {
    sid       = "EpisodeLog"
    effect    = "Allow"
    actions   = ["logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.episodes.arn}:*"]
  }

  statement {
    sid       = "SpotWarningsLog"
    effect    = "Allow"
    actions   = ["logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.spot_interruptions.arn}:*"]
  }

  statement {
    sid       = "PutMetrics"
    effect    = "Allow"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = [var.metric_namespace]
    }
  }

  # Neither read supports resource-level scoping or the namespace condition key,
  # so they are a separate "*" statement. GetMetricStatistics is the per-minute
  # heartbeat backfill; GetMetricData recovers the true outage edges at alarm
  # time.
  statement {
    sid       = "ReadMetrics"
    effect    = "Allow"
    actions   = ["cloudwatch:GetMetricData", "cloudwatch:GetMetricStatistics"]
    resources = ["*"]
  }

  # Describe* calls don't support resource-level scoping.
  statement {
    sid    = "DescribeInfra"
    effect = "Allow"
    actions = [
      "ec2:DescribeInstances",
      "ec2:DescribeSpotPriceHistory",
      "autoscaling:DescribeAutoScalingGroups",
      "autoscaling:DescribeScalingActivities",
      "autoscaling:DescribeInstanceRefreshes",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "State"
    effect    = "Allow"
    actions   = ["ssm:GetParameter", "ssm:PutParameter"]
    resources = [aws_ssm_parameter.state.arn]
  }

  # Markers: read-only; the writers own the write side. Cause attribution
  # (availability.py's classify_cause()) reads these back.
  dynamic "statement" {
    for_each = length(var.markers) > 0 ? [1] : []
    content {
      sid       = "Markers"
      effect    = "Allow"
      actions   = ["ssm:GetParameter"]
      resources = [for m in var.markers : m.arn]
    }
  }

  # Deploy cause attribution: list/read this app's own deployment history to
  # check whether one was created around the outage start. All three actions
  # authorize against the deployment group (Service Authorization Reference,
  # AWS CodeDeploy).
  dynamic "statement" {
    for_each = var.codedeploy == null ? [] : [var.codedeploy]
    content {
      sid    = "CodeDeployReadOnly"
      effect = "Allow"
      actions = [
        "codedeploy:ListDeployments",
        "codedeploy:BatchGetDeployments",
        "codedeploy:GetDeployment",
      ]
      resources = [
        "arn:${data.aws_partition.current.partition}:codedeploy:${data.aws_region.current.region}:${local.account_id}:deploymentgroup:${statement.value.app_name}/${statement.value.deployment_group_name}",
      ]
    }
  }

  statement {
    sid       = "Notify"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
  }
}

resource "aws_iam_role_policy" "availability" {
  name   = "${var.name_prefix}-availability"
  role   = aws_iam_role.availability.id
  policy = data.aws_iam_policy_document.availability.json
}
