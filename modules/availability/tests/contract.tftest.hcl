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
  name_prefix      = "example-site"
  metric_namespace = "ExampleSite"
  primary_domain   = "example.com"
  asg_name         = "example-site-asg"
  alert_email      = "ops@example.com"
  active           = true
  codedeploy = {
    app_name              = "example-site"
    deployment_group_name = "example-site"
    deliberate_creators   = ["user"]
  }
}

run "probe_has_cpu_headroom" {
  command = plan

  assert {
    condition     = aws_lambda_function.availability.memory_size == 512
    error_message = "The canary needs 512 MB: Lambda CPU scales with memory, and a throttled probe measures the function."
  }
}

run "names_derive_from_prefix" {
  command = plan

  assert {
    condition     = aws_lambda_function.availability.function_name == "example-site-availability"
    error_message = "Lambda function name"
  }

  assert {
    condition     = aws_iam_role.availability.name == "example-site-availability"
    error_message = "IAM role name"
  }

  assert {
    condition     = aws_iam_role_policy.availability.name == "example-site-availability"
    error_message = "IAM policy name"
  }

  assert {
    condition     = aws_cloudwatch_log_group.lambda.name == "/aws/lambda/example-site-availability"
    error_message = "Lambda log group name"
  }

  assert {
    condition     = aws_sns_topic.alerts.name == "example-site-alerts"
    error_message = "SNS topic name"
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.site_down.alarm_name == "example-site-site-down"
    error_message = "Alarm name"
  }

  assert {
    condition = alltrue([
      aws_cloudwatch_event_rule.schedule.name == "example-site-availability-schedule",
      aws_cloudwatch_event_rule.alarm_state.name == "example-site-availability-alarm-state",
      aws_cloudwatch_event_rule.instance_refresh_change.name == "example-site-instance-refresh-change",
      aws_cloudwatch_event_rule.deployment_change[0].name == "example-site-deployment-change",
      aws_cloudwatch_event_rule.spot_interruption.name == "example-site-spot-interruption",
    ])
    error_message = "Event rule names"
  }

  assert {
    condition     = aws_ssm_parameter.state.name == "/example-site/availability/state"
    error_message = "State parameter name"
  }

  assert {
    condition     = aws_cloudwatch_log_group.episodes.name == "/example-site/availability-episodes"
    error_message = "Episodes log group name"
  }

  assert {
    condition     = aws_cloudwatch_log_group.spot_interruptions.name == "/aws/events/example-site-spot-interruptions"
    error_message = "Spot log group name"
  }

  assert {
    condition     = aws_cloudwatch_log_resource_policy.spot_log_delivery.policy_name == "example-site-spot-eventbridge"
    error_message = "Log resource policy name"
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.site_down.namespace == "ExampleSite"
    error_message = "Alarm namespace"
  }
}

run "no_codedeploy_drops_deployment_change" {
  command = plan

  variables {
    codedeploy = null
  }

  assert {
    condition     = length(aws_cloudwatch_event_rule.deployment_change) == 0
    error_message = "deployment_change rule must not exist without codedeploy"
  }

  assert {
    condition     = length(aws_cloudwatch_event_target.deployment_change) == 0 && length(aws_lambda_permission.deployment_change) == 0
    error_message = "deployment_change target and permission must not exist without codedeploy"
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["CODEDEPLOY_APP_NAME"] == ""
    error_message = "CODEDEPLOY_APP_NAME must be empty"
  }
}

run "heartbeat_keeps_the_schedule" {
  command = plan

  variables {
    canary_enabled = false
  }

  assert {
    condition = (
      aws_cloudwatch_event_rule.schedule.state == "ENABLED" &&
      aws_cloudwatch_event_target.schedule.target_id == "availability-lambda"
    )
    error_message = "The schedule must stay on with canary_enabled = false: it runs the heartbeat backfill"
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["CANARY_ENABLED"] == "false"
    error_message = "CANARY_ENABLED must be false"
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.site_down.alarm_description == "No SiteUp heartbeat from example.com."
    error_message = "Alarm description must name the heartbeat"
  }
}

run "latency_metric_defaults_on" {
  command = plan

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["LATENCY_METRIC_ENABLED"] == "true"
    error_message = "LATENCY_METRIC_ENABLED must default to true"
  }
}

run "latency_metric_disabled" {
  command = plan

  variables {
    latency_metric_enabled = false
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["LATENCY_METRIC_ENABLED"] == "false"
    error_message = "LATENCY_METRIC_ENABLED must be false"
  }
}

run "planned_causes_default_and_override" {
  command = plan

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["PLANNED_CAUSES"] == "rightsize,deploy,instance-refresh,capacity-change,backup"
    error_message = "PLANNED_CAUSES must default to the deliberate causes"
  }
}

run "planned_causes_empty_counts_every_outage" {
  command = plan

  variables {
    planned_causes = []
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["PLANNED_CAUSES"] == ""
    error_message = "An empty planned_causes must reach the function as an empty list"
  }
}

run "planned_causes_rejects_unknown_cause" {
  command = plan

  variables {
    planned_causes = ["maintenance"]
  }

  expect_failures = [var.planned_causes]
}

run "alarm_defaults_to_two_of_three" {
  command = plan

  assert {
    condition     = aws_cloudwatch_metric_alarm.site_down.evaluation_periods == 3 && aws_cloudwatch_metric_alarm.site_down.datapoints_to_alarm == 2
    error_message = "The default alarm must stay 2 of 3"
  }
}

run "alarm_takes_one_of_three" {
  command = plan

  variables {
    site_down_alarm = { datapoints_to_alarm = 1 }
  }

  assert {
    condition     = aws_cloudwatch_metric_alarm.site_down.evaluation_periods == 3 && aws_cloudwatch_metric_alarm.site_down.datapoints_to_alarm == 1
    error_message = "site_down_alarm must set the datapoints and keep the default periods"
  }
}

run "alarm_rejects_more_datapoints_than_periods" {
  command = plan

  variables {
    site_down_alarm = { evaluation_periods = 2, datapoints_to_alarm = 3 }
  }

  expect_failures = [var.site_down_alarm]
}

run "markers_omitted_leaves_params_empty_and_no_statement" {
  command = plan

  assert {
    condition = alltrue([
      aws_lambda_function.availability.environment[0].variables["LAST_RIGHTSIZE_PARAM"] == "",
      aws_lambda_function.availability.environment[0].variables["LAST_HEALTH_WATCHDOG_PARAM"] == "",
      aws_lambda_function.availability.environment[0].variables["LAST_BACKUP_SNAPSHOT_PARAM"] == "",
      aws_lambda_function.availability.environment[0].variables["REFRESH_REASON_PARAM"] == "",
    ])
    error_message = "Omitted markers must reach the function as empty parameter names"
  }

  assert {
    condition     = !contains([for s in data.aws_iam_policy_document.availability.statement : s.sid], "Markers")
    error_message = "No Markers statement without markers"
  }
}

run "one_marker_reaches_env_and_policy" {
  command = plan

  variables {
    markers = {
      rightsize = {
        name = "/example-site/rightsize/last"
        arn  = "arn:aws:ssm:us-east-1:123456789012:parameter/example-site/rightsize/last"
      }
    }
  }

  assert {
    condition = alltrue([
      aws_lambda_function.availability.environment[0].variables["LAST_RIGHTSIZE_PARAM"] == "/example-site/rightsize/last",
      aws_lambda_function.availability.environment[0].variables["LAST_HEALTH_WATCHDOG_PARAM"] == "",
      aws_lambda_function.availability.environment[0].variables["LAST_BACKUP_SNAPSHOT_PARAM"] == "",
      aws_lambda_function.availability.environment[0].variables["REFRESH_REASON_PARAM"] == "",
    ])
    error_message = "Only the supplied marker name may reach the function"
  }

  assert {
    condition = [for s in data.aws_iam_policy_document.availability.statement : s.resources if s.sid == "Markers"][0] == toset([
      "arn:aws:ssm:us-east-1:123456789012:parameter/example-site/rightsize/last",
    ])
    error_message = "The Markers statement must list only the supplied marker ARN"
  }
}

run "ami_refresh_marker_reaches_env_and_policy" {
  command = plan

  variables {
    markers = {
      ami_refresh = {
        name = "/example-site/ami-updater/refresh-reason"
        arn  = "arn:aws:ssm:us-east-1:123456789012:parameter/example-site/ami-updater/refresh-reason"
      }
    }
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["REFRESH_REASON_PARAM"] == "/example-site/ami-updater/refresh-reason"
    error_message = "The ami_refresh marker name must reach the function as REFRESH_REASON_PARAM"
  }

  assert {
    condition = [for s in data.aws_iam_policy_document.availability.statement : s.resources if s.sid == "Markers"][0] == toset([
      "arn:aws:ssm:us-east-1:123456789012:parameter/example-site/ami-updater/refresh-reason",
    ])
    error_message = "The Markers statement must grant read on the ami_refresh marker"
  }
}

run "markers_reject_unknown_key" {
  command = plan

  variables {
    markers = {
      nightly = { name = "/example-site/nightly", arn = "arn:aws:ssm:us-east-1:123456789012:parameter/example-site/nightly" }
    }
  }

  expect_failures = [var.markers]
}

run "codedeploy_omitted_leaves_env_empty" {
  command = plan

  variables {
    codedeploy = null
  }

  assert {
    condition = alltrue([
      aws_lambda_function.availability.environment[0].variables["CODEDEPLOY_DEPLOYMENT_GROUP"] == "",
      aws_lambda_function.availability.environment[0].variables["DELIBERATE_DEPLOYMENT_CREATORS"] == "",
    ])
    error_message = "Omitted codedeploy must reach the function as empty values"
  }
}

run "codedeploy_values_reach_env" {
  command = plan

  variables {
    codedeploy = {
      app_name              = "example-site"
      deployment_group_name = "example-group"
      deliberate_creators   = ["user", "CodeDeployRollback"]
    }
  }

  assert {
    condition = alltrue([
      aws_lambda_function.availability.environment[0].variables["CODEDEPLOY_APP_NAME"] == "example-site",
      aws_lambda_function.availability.environment[0].variables["CODEDEPLOY_DEPLOYMENT_GROUP"] == "example-group",
      aws_lambda_function.availability.environment[0].variables["DELIBERATE_DEPLOYMENT_CREATORS"] == "user,CodeDeployRollback",
    ])
    error_message = "codedeploy values must reach the function"
  }
}

run "planned_causes_null_means_every_deliberate_cause" {
  command = plan

  variables {
    planned_causes = null
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["PLANNED_CAUSES"] == "rightsize,deploy,instance-refresh,capacity-change,backup"
    error_message = "A null planned_causes must reach the function as every deliberate cause"
  }
}

run "codedeploy_policy_grants_no_deployment_resource" {
  command = plan

  assert {
    condition = alltrue([
      for r in flatten([for s in data.aws_iam_policy_document.availability.statement : tolist(s.resources) if s.sid == "CodeDeployReadOnly"]) :
      !strcontains(r, ":deployment:")
    ])
    error_message = "CodeDeploy has no deployment resource type: the policy must name the deployment group only"
  }
}

run "markers_null_means_none" {
  command = plan

  variables {
    markers = null
  }

  assert {
    condition     = aws_lambda_function.availability.environment[0].variables["LAST_RIGHTSIZE_PARAM"] == ""
    error_message = "A null markers map must behave as an empty one."
  }
}

run "markers_reject_null_entry" {
  command = plan

  variables {
    markers = {
      rightsize = null
    }
  }

  expect_failures = [var.markers]
}
