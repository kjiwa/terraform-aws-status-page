# Status Lambda behind a Function URL that CloudFront reaches via OAC (see
# cloudfront.tf). lambda/status.py's docstring covers the code structure and the
# plugin interface; the consumer owns the distribution.

data "aws_partition" "current" {}
data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

locals {
  episodes_log_stream = "episodes"
  changes_log_stream  = "changes"
  shell_key_prefix    = trimprefix(var.path_prefix, "/")

  plugin_files = fileset(var.plugin_dir, "*.py")

  # Each value is its input or null; module_environment is the one place null
  # becomes the empty string the Lambda reads as unset. Keys set here win over
  # var.plugin_environment in the merge below.
  module_settings = {
    PATH_PREFIX                    = var.path_prefix
    NAME_PREFIX                    = var.name_prefix
    ASG_NAME                       = var.asg_name
    CODEDEPLOY_APP_NAME            = try(var.codedeploy.app_name, null)
    CODEDEPLOY_DEPLOYMENT_GROUP    = try(var.codedeploy.deployment_group_name, null)
    DELIBERATE_DEPLOYMENT_CREATORS = try(join(",", var.codedeploy.deliberate_creators), null)
    CODEPIPELINE_NAME              = try(var.codedeploy.pipeline_name, null)
    SOURCE_REPO                    = var.source_repo
    ECR_REPO_NAME                  = try(var.codedeploy.ecr_repository_name, null)
    EBS_VOLUME_ID                  = var.ebs_volume_id
    STORAGE_BUCKET_NAME            = var.storage_bucket_name
    BACKUP_VAULT_NAME              = try(var.backup.vault_name, null)
    BACKUP_MODE                    = try(var.backup.mode, null)
    BACKUP_SCHEDULE                = try(var.backup.schedule, null)
    BACKUP_RETENTION_DAYS          = try(var.backup.retention_days, null)
    BACKUP_RESOURCE_COUNT          = try(var.backup.resource_count, null)
    BACKUP_REMOTE_RETENTION_DAYS   = try(var.backup.remote_retention_days, null)
    BACKUP_REGION                  = try(var.backup.region, null)
    BACKUP_COPY_VAULT_ARN          = try(var.backup.copy_vault_arn, null)
    BACKUP_DEST_READER_ROLE_ARN    = try(var.backup.dest_reader_role_arn, null)
    SPOT_ENABLED                   = var.spot_enabled
    BEDROCK_ENABLED                = var.bedrock != null
    BEDROCK_REGION                 = try(var.bedrock.region, null)
    BEDROCK_MODEL_ID               = try(var.bedrock.model_id, null)
    BEDROCK_MAX_REQUESTS           = try(var.bedrock.max_requests, null)
    BEDROCK_MAX_TOKENS             = try(var.bedrock.max_tokens, null)
    BEDROCK_MAX_CONTEXT_LENGTH     = try(var.bedrock.max_context_length, null)
    EPISODES_LOG_GROUP             = var.episodes_log_group
    EPISODES_LOG_STREAM            = local.episodes_log_stream
    CHANGES_LOG_STREAM             = local.changes_log_stream
    SPOT_INTERRUPTIONS_LOG_GROUP   = var.spot_interruptions_log_group
    SITEUP_METRIC_NAMESPACE        = var.siteup_metric_namespace
    MONTHLY_BUDGET_USD             = try(var.cost.monthly_budget_usd, null)
    COST_ENABLED                   = var.cost != null
    HOST_METRICS_ENABLED           = var.host_metrics != null
    VOLUME_METRICS_ENABLED         = try(var.host_metrics.volume_metrics, false)
    PUBLIC_RELIABILITY             = var.public_reliability
  }

  module_environment = { for k, v in local.module_settings : k => v == null ? "" : tostring(v) }
}

# output_path lives outside lambda/ to avoid recursive packaging on re-apply.
# The handler and the plugin's top-level modules sit side by side at the zip
# root, where `import plugin` finds them.
data "archive_file" "status" {
  type        = "zip"
  output_path = "${path.module}/dist/status.zip"

  source {
    content  = file("${path.module}/lambda/status.py")
    filename = "status.py"
  }

  dynamic "source" {
    for_each = local.plugin_files
    content {
      content  = file("${var.plugin_dir}/${source.value}")
      filename = source.value
    }
  }
}

resource "aws_lambda_function" "status" {
  function_name    = "${var.name_prefix}-status"
  role             = aws_iam_role.status.arn
  runtime          = "python3.13"
  architectures    = ["arm64"]
  handler          = "status.handler"
  filename         = data.archive_file.status.output_path
  source_code_hash = data.archive_file.status.output_base64sha256
  # Lambda scales vCPU with memory; the panel fan-out in lambda/status.py is
  # CPU-bound waiting on network I/O across threads, so roughly 4x the CPU at
  # 512 MB cuts wall time by close to the same factor, leaving GB-seconds (and
  # so cost) close to a wash while cold-start import time drops too.
  memory_size = 512
  timeout     = 20

  reserved_concurrent_executions = var.reserved_concurrency

  # CloudFront can invoke within seconds of creation; without this the runtime
  # auto-creates the log group first and Terraform's create conflicts.
  depends_on = [aws_cloudwatch_log_group.status_lambda]

  environment {
    variables = merge(var.plugin_environment, local.module_environment)
  }

  tags = {
    Name = "${var.name_prefix}-status"
  }
}

resource "aws_lambda_function_url" "status" {
  function_name      = aws_lambda_function.status.function_name
  authorization_type = "AWS_IAM"
}

resource "aws_cloudwatch_log_group" "status_lambda" {
  name              = "/aws/lambda/${var.name_prefix}-status"
  retention_in_days = var.log_retention_days

  tags = {
    Name = "${var.name_prefix}-status-lambda"
  }
}
