mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "us-east-1"
    }
  }
}

variables {
  name_prefix                  = "example-site"
  bucket_name                  = "example-site-status"
  plugin_dir                   = "tests/plugin"
  config_js                    = "window.statusConfig = {};"
  auth_header                  = "X-Example-Token"
  distribution_arn             = "arn:aws:cloudfront::123456789012:distribution/EXAMPLE"
  asg_name                     = "example-site-asg"
  episodes_log_group           = "/example-site/availability-episodes"
  spot_interruptions_log_group = "/aws/events/example-site-spot-interruptions"
  siteup_metric_namespace      = "ExampleSite"
  codedeploy = {
    app_name              = "example-site"
    deployment_group_name = "example-site"
    pipeline_name         = "example-site"
    ecr_repository_name   = "example-site"
    ecr_repository_arn    = "arn:aws:ecr:us-east-1:123456789012:repository/example-site"
    deliberate_creators   = ["user"]
  }
}

run "names_derive_from_prefix" {
  command = plan

  assert {
    condition = alltrue([
      aws_lambda_function.status.function_name == "example-site-status",
      aws_iam_role.status.name == "example-site-status",
      aws_iam_role_policy.status.name == "example-site-status",
      aws_cloudwatch_log_group.status_lambda.name == "/aws/lambda/example-site-status",
      aws_cloudfront_origin_access_control.status.name == "example-site-status",
      aws_cloudfront_origin_access_control.status_assets.name == "example-site-status-assets",
      aws_cloudfront_origin_request_policy.status.name == "example-site-status",
      aws_cloudfront_function.status_rewrite.name == "example-site-status-index-rewrite",
      aws_s3_bucket.status_assets.bucket == "example-site-status",
    ])
    error_message = "Resource names must derive from name_prefix and bucket_name."
  }

  assert {
    condition = alltrue([
      aws_s3_object.status_shell.key == "status/index.html",
      aws_s3_object.status_config.key == "status/config.js",
      aws_s3_object.status_icon.key == "status/icon.svg",
    ])
    error_message = "Shell, config and icon keys must sit under the path prefix without its leading slash."
  }
}

run "rewrite_flag_marks_function_behaviors" {
  command = plan

  assert {
    condition     = [for b in output.behaviors : b.path_pattern if b.rewrite] == ["/status", "/status/"]
    error_message = "Only the two shell paths carry the rewrite function."
  }

  assert {
    condition     = [for o in output.origins : o.origin_id if o.custom_origin] == ["status-lambda"]
    error_message = "Only the Lambda origin is a custom origin."
  }
}

run "icon_defaults_to_empty_svg" {
  command = plan

  assert {
    condition = alltrue([
      aws_s3_object.status_icon.content == "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"0\" height=\"0\"/>",
      aws_s3_object.status_icon.content_type == "image/svg+xml",
      aws_s3_object.status_icon.cache_control == "public, max-age=60",
    ])
    error_message = "A null icon_svg serves an empty SVG as image/svg+xml with a 60 second cache."
  }
}

run "icon_svg_sets_content" {
  command = plan

  variables {
    icon_svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"1\"/></svg>"
  }

  assert {
    condition     = aws_s3_object.status_icon.content == var.icon_svg
    error_message = "icon_svg must be served verbatim."
  }
}

run "behaviors_without_public" {
  command = plan

  assert {
    condition     = length(output.behaviors) == 6
    error_message = "Six behaviors without public_reliability."
  }

  assert {
    condition     = [for b in output.behaviors : b.path_pattern if b.origin_id == "status-s3"] == ["/status", "/status/", "/status/config.js", "/status/icon.svg"]
    error_message = "The shell, its slash form, config.js and icon.svg route to the S3 origin."
  }
}

run "behaviors_with_public" {
  command = plan

  variables {
    public_reliability = true
  }

  assert {
    condition     = length(output.behaviors) == 7
    error_message = "Seven behaviors with public_reliability."
  }

  assert {
    condition     = [for b in output.behaviors : b.path_pattern][6] == "/status/public"
    error_message = "The public behavior comes last."
  }
}

run "no_codedeploy_drops_panel_and_iam" {
  command = plan

  variables {
    codedeploy = null
  }

  assert {
    condition     = aws_lambda_function.status.environment[0].variables["CODEDEPLOY_APP_NAME"] == ""
    error_message = "CODEDEPLOY_APP_NAME must be empty without codedeploy."
  }

  assert {
    condition     = length([for s in data.aws_iam_policy_document.status.statement : s if contains(["Deployments", "PipelineCommits", "EcrDescribeImages"], s.sid)]) == 0
    error_message = "No CodeDeploy, CodePipeline or ECR statement without codedeploy."
  }
}

run "codedeploy_adds_iam" {
  command = plan

  assert {
    condition     = length([for s in data.aws_iam_policy_document.status.statement : s if contains(["Deployments", "PipelineCommits", "EcrDescribeImages"], s.sid)]) == 3
    error_message = "CodeDeploy, CodePipeline and ECR statements with codedeploy."
  }
}

run "plugin_environment_cannot_override_module_keys" {
  command = plan

  variables {
    plugin_environment = {
      PATH_PREFIX = "/hijacked"
      EXTRA       = "kept"
    }
  }

  assert {
    condition     = aws_lambda_function.status.environment[0].variables["PATH_PREFIX"] == "/status"
    error_message = "plugin_environment must not override PATH_PREFIX."
  }

  assert {
    condition     = aws_lambda_function.status.environment[0].variables["EXTRA"] == "kept"
    error_message = "plugin_environment keys the module does not set must pass through."
  }
}

run "path_prefix_requires_leading_slash" {
  command = plan

  variables {
    path_prefix = "status"
  }

  expect_failures = [var.path_prefix]
}

run "path_prefix_rejects_trailing_slash" {
  command = plan

  variables {
    path_prefix = "/status/"
  }

  expect_failures = [var.path_prefix]
}

run "plugin_dir_requires_plugin" {
  command = plan

  variables {
    plugin_dir = "lambda"
  }

  expect_failures = [var.plugin_dir]
}

run "bedrock_limits_are_optional" {
  command = plan

  variables {
    bedrock = {
      region   = "us-west-2"
      model_id = "example-model"
    }
  }

  assert {
    condition     = aws_lambda_function.status.environment[0].variables["BEDROCK_MAX_TOKENS"] == ""
    error_message = "An omitted Bedrock limit must reach the Lambda as an empty string."
  }
}

run "rewrite_function_code_is_stable" {
  command = plan

  assert {
    condition     = aws_cloudfront_function.status_rewrite.code == "function handler(event) {\n  var request = event.request;\n  var uri = request.uri;\n  if (uri === '/status' || uri === '/status/') {\n    request.uri = '/status/index.html';\n  }\n  return request;\n}\n"
    error_message = "The rewrite function must render the same text for /status."
  }
}

run "rewrite_function_follows_path_prefix" {
  command = plan

  variables {
    path_prefix = "/_status"
  }

  assert {
    condition     = strcontains(aws_cloudfront_function.status_rewrite.code, "request.uri = '/_status/index.html'")
    error_message = "The rewrite function must name the configured path_prefix."
  }
}

run "path_prefix_rejects_quote" {
  command = plan

  variables {
    path_prefix = "/sta'tus"
  }

  expect_failures = [var.path_prefix]
}

run "path_prefix_rejects_wildcard" {
  command = plan

  variables {
    path_prefix = "/status/*"
  }

  expect_failures = [var.path_prefix]
}

run "path_prefix_accepts_underscore" {
  command = plan

  variables {
    path_prefix = "/_status"
  }

  assert {
    condition     = aws_lambda_function.status.environment[0].variables["PATH_PREFIX"] == "/_status"
    error_message = "An unreserved-character prefix must be accepted."
  }
}

run "omitted_inputs_render_empty_env" {
  command = plan

  assert {
    condition = alltrue([
      aws_lambda_function.status.environment[0].variables["SOURCE_REPO"] == "",
      aws_lambda_function.status.environment[0].variables["EBS_VOLUME_ID"] == "",
      aws_lambda_function.status.environment[0].variables["STORAGE_BUCKET_NAME"] == "",
    ])
    error_message = "Omitted source_repo, ebs_volume_id and storage_bucket_name must reach the Lambda as empty strings."
  }
}

run "set_inputs_render_env" {
  command = plan

  variables {
    source_repo         = "example/example-site"
    ebs_volume_id       = "vol-0123456789abcdef0"
    storage_bucket_name = "example-site-storage"
    spot_enabled        = true
  }

  assert {
    condition = alltrue([
      aws_lambda_function.status.environment[0].variables["SOURCE_REPO"] == "example/example-site",
      aws_lambda_function.status.environment[0].variables["EBS_VOLUME_ID"] == "vol-0123456789abcdef0",
      aws_lambda_function.status.environment[0].variables["STORAGE_BUCKET_NAME"] == "example-site-storage",
      aws_lambda_function.status.environment[0].variables["SPOT_ENABLED"] == "true",
    ])
    error_message = "Set inputs must reach the Lambda verbatim."
  }
}

run "backup_vault_only_reports_unknown_numbers" {
  command = plan

  variables {
    backup = {
      vault_name = "example-site-vault"
    }
  }

  assert {
    condition = alltrue([
      aws_lambda_function.status.environment[0].variables["BACKUP_VAULT_NAME"] == "example-site-vault",
      aws_lambda_function.status.environment[0].variables["BACKUP_RETENTION_DAYS"] == "",
      aws_lambda_function.status.environment[0].variables["BACKUP_RESOURCE_COUNT"] == "",
      aws_lambda_function.status.environment[0].variables["BACKUP_REMOTE_RETENTION_DAYS"] == "",
      aws_lambda_function.status.environment[0].variables["BACKUP_COPY_VAULT_ARN"] == "",
    ])
    error_message = "Omitted backup fields must reach the Lambda as empty strings."
  }

  assert {
    condition     = !contains([for s in data.aws_iam_policy_document.status.statement : s.sid], "AssumeVaultReaderRole")
    error_message = "No reader-role statement without dest_reader_role_arn."
  }
}

run "backup_numbers_render" {
  command = plan

  variables {
    backup = {
      vault_name            = "example-site-vault"
      retention_days        = 35
      resource_count        = 2
      remote_retention_days = 0
    }
  }

  assert {
    condition = alltrue([
      aws_lambda_function.status.environment[0].variables["BACKUP_RETENTION_DAYS"] == "35",
      aws_lambda_function.status.environment[0].variables["BACKUP_RESOURCE_COUNT"] == "2",
      aws_lambda_function.status.environment[0].variables["BACKUP_REMOTE_RETENTION_DAYS"] == "0",
    ])
    error_message = "Supplied backup numbers, zero included, must render as given."
  }
}

run "same_account_copy_vault_joins_describe" {
  command = plan

  variables {
    backup = {
      vault_name     = "example-site-vault"
      copy_vault_arn = "arn:aws:backup:us-west-2:123456789012:backup-vault:example-site-copy"
    }
  }

  assert {
    condition = [for s in data.aws_iam_policy_document.status.statement : s.resources if s.sid == "DescribeBackupVault"][0] == toset([
      "arn:aws:backup:us-east-1:123456789012:backup-vault:example-site-vault",
      "arn:aws:backup:us-west-2:123456789012:backup-vault:example-site-copy",
    ])
    error_message = "A copy vault without a reader role must join DescribeBackupVault."
  }
}

run "reader_role_adds_assume_and_drops_copy_vault" {
  command = plan

  variables {
    backup = {
      vault_name           = "example-site-vault"
      copy_vault_arn       = "arn:aws:backup:us-west-2:123456789012:backup-vault:example-site-copy"
      dest_reader_role_arn = "arn:aws:iam::123456789012:role/example-site-reader"
    }
  }

  assert {
    condition     = [for s in data.aws_iam_policy_document.status.statement : s.resources if s.sid == "AssumeVaultReaderRole"][0] == toset(["arn:aws:iam::123456789012:role/example-site-reader"])
    error_message = "A reader role must add an AssumeVaultReaderRole statement for it."
  }

  assert {
    condition     = [for s in data.aws_iam_policy_document.status.statement : s.resources if s.sid == "DescribeBackupVault"][0] == toset(["arn:aws:backup:us-east-1:123456789012:backup-vault:example-site-vault"])
    error_message = "A reader role replaces the copy vault grant."
  }
}

run "codedeploy_policy_grants_no_deployment_resource" {
  command = plan

  assert {
    condition = alltrue([
      for r in flatten([for s in data.aws_iam_policy_document.status.statement : tolist(s.resources) if s.sid == "Deployments"]) :
      !strcontains(r, ":deployment:")
    ])
    error_message = "CodeDeploy has no deployment resource type: the policy must name the deployment group only."
  }
}

run "assets_bucket_is_versioned_and_encrypted" {
  command = plan

  assert {
    condition     = aws_s3_bucket_versioning.status_assets.versioning_configuration[0].status == "Enabled"
    error_message = "The assets bucket must be versioned."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.status_assets.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "The assets bucket must use SSE-S3."
  }
}

run "backup_rejects_empty_copy_vault_arn" {
  command = plan

  variables {
    backup = {
      vault_name     = "example-vault"
      copy_vault_arn = ""
    }
  }

  expect_failures = [var.backup]
}

run "backup_rejects_empty_reader_role_arn" {
  command = plan

  variables {
    backup = {
      vault_name           = "example-vault"
      dest_reader_role_arn = ""
    }
  }

  expect_failures = [var.backup]
}

run "without_fonts_the_shell_is_the_built_file" {
  command = plan

  assert {
    condition = alltrue([
      aws_s3_object.status_shell.source == "./dist/status.html",
      aws_s3_object.status_shell.content == null,
      length(aws_s3_object.status_fonts) == 0,
    ])
    error_message = "Without fonts the shell is uploaded from dist and no font object exists."
  }
}

run "fonts_are_uploaded_routed_and_declared" {
  command = plan

  variables {
    fonts = [
      { family = "Example Mono", weight = 400, woff2_base64 = "d09GMg==" },
      { family = "Example Mono", weight = 700, woff2_base64 = "d09GMg==" },
    ]
  }

  assert {
    condition = alltrue([
      keys(aws_s3_object.status_fonts) == ["status/fonts/example-mono-400.woff2", "status/fonts/example-mono-700.woff2"],
      alltrue([for o in aws_s3_object.status_fonts : o.content_type == "font/woff2" && o.content_base64 == "d09GMg=="]),
    ])
    error_message = "Each font is uploaded under <path_prefix>/fonts/ as font/woff2 from its base64."
  }

  assert {
    condition     = [for b in output.behaviors : b.path_pattern if b.origin_id == "status-s3"] == ["/status", "/status/", "/status/config.js", "/status/icon.svg", "/status/fonts/example-mono-400.woff2", "/status/fonts/example-mono-700.woff2"]
    error_message = "Each font has its own exact S3 behavior."
  }

  assert {
    condition = alltrue([
      length(split("@font-face", aws_s3_object.status_shell.content)) == length(split("@font-face", file("dist/status.html"))) + 2,
      strcontains(aws_s3_object.status_shell.content, "@font-face{font-family:\"Example Mono\";font-weight:700;font-display:swap;src:url(\"/status/fonts/example-mono-700.woff2\") format(\"woff2\")}"),
      strcontains(aws_s3_object.status_shell.content, "</style></head>"),
    ])
    error_message = "The shell declares one @font-face per font before </head>."
  }
}

run "fonts_reject_an_unsafe_family" {
  command = plan

  variables {
    fonts = [{ family = "a\"b", weight = 400, woff2_base64 = "d09GMg==" }]
  }

  expect_failures = [var.fonts]
}

run "fonts_reject_an_odd_weight" {
  command = plan

  variables {
    fonts = [{ family = "Example", weight = 450, woff2_base64 = "d09GMg==" }]
  }

  expect_failures = [var.fonts]
}

run "fonts_reject_bad_base64" {
  command = plan

  variables {
    fonts = [{ family = "Example", weight = 400, woff2_base64 = "not base64" }]
  }

  expect_failures = [var.fonts]
}

run "fonts_reject_a_shared_file_name" {
  command = plan

  variables {
    fonts = [
      { family = "Example Mono", weight = 400, woff2_base64 = "d09GMg==" },
      { family = "example-mono", weight = 400, woff2_base64 = "d09GMg==" },
    ]
  }

  expect_failures = [var.fonts]
}

run "without_suite_css_no_stylesheet_object_exists" {
  command = plan

  assert {
    condition     = length(aws_s3_object.status_suite_css) == 0
    error_message = "Without suite_css no stylesheet object exists."
  }

  assert {
    condition     = !contains([for b in output.behaviors : b.path_pattern], "/status/suite.css")
    error_message = "Without suite_css no behavior routes the stylesheet."
  }
}

run "suite_css_is_uploaded_beside_config_and_routed" {
  command = plan

  variables {
    config_js = "window.STATUS_CONFIG = { suite: { name: \"Example\", url: \"/\" } };"
    suite_css = "/* suite-kit 1 */\n.suite-bar { display: flex; }\n"
  }

  assert {
    condition = alltrue([
      aws_s3_object.status_suite_css[0].key == "status/suite.css",
      aws_s3_object.status_suite_css[0].content_type == "text/css",
      aws_s3_object.status_suite_css[0].cache_control == aws_s3_object.status_config.cache_control,
      startswith(aws_s3_object.status_suite_css[0].content, "/* suite-kit 1 */"),
    ])
    error_message = "suite_css is uploaded as text/css beside config.js with the same caching."
  }

  assert {
    condition     = contains([for b in output.behaviors : b.path_pattern if b.origin_id == "status-s3"], "/status/suite.css")
    error_message = "The stylesheet has its own exact S3 behavior."
  }
}

run "suite_css_rejects_a_wrong_first_line" {
  command = plan

  variables {
    suite_css = "/* suite-kit 2 */\n.suite-bar {}\n"
  }

  expect_failures = [var.suite_css]
}

run "suite_css_without_a_suite_is_allowed" {
  command = plan

  variables {
    suite_css = "/* suite-kit 1 */\n"
  }

  assert {
    condition     = length(aws_s3_object.status_suite_css) == 1
    error_message = "suite_css alone still uploads the stylesheet."
  }
}
