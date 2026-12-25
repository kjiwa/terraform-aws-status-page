# availability

Probe, episode and change recorder, alarms, Spot interruption capture.

<!-- BEGIN_TF_DOCS -->
## Requirements

| Name | Version |
| ---- | ------- |
| terraform | >= 1.15 |
| archive | >= 2.7 |
| aws | >= 6.45 |

## Resources

| Name | Type |
| ---- | ---- |
| [aws_cloudwatch_event_rule.alarm_state](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_rule.deployment_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_rule.instance_refresh_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_rule.schedule](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_rule.spot_interruption](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_target.alarm_state](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_event_target.deployment_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_event_target.instance_refresh_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_event_target.schedule](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_event_target.spot_lambda](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_event_target.spot_log](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_log_group.episodes](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_log_group.lambda](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_log_group.spot_interruptions](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_log_resource_policy.spot_log_delivery](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_resource_policy) | resource |
| [aws_cloudwatch_log_stream.changes](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_stream) | resource |
| [aws_cloudwatch_log_stream.episodes](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_stream) | resource |
| [aws_cloudwatch_log_stream.spot_warnings](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_stream) | resource |
| [aws_cloudwatch_metric_alarm.site_down](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_iam_role.availability](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role_policy.availability](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_lambda_function.availability](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function) | resource |
| [aws_lambda_permission.alarm_state](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.deployment_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.instance_refresh_change](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.schedule](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.spot_interruption](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_sns_topic.alerts](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sns_topic) | resource |
| [aws_sns_topic_policy.alerts](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sns_topic_policy) | resource |
| [aws_sns_topic_subscription.alerts_email](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sns_topic_subscription) | resource |
| [aws_ssm_parameter.state](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ssm_parameter) | resource |
| [archive_file.availability](https://registry.terraform.io/providers/hashicorp/archive/latest/docs/data-sources/file) | data source |
| [aws_caller_identity.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/caller_identity) | data source |
| [aws_iam_policy_document.alerts_topic](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.availability](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.lambda_assume](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.spot_log_delivery](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_partition.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/partition) | data source |
| [aws_region.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/region) | data source |

## Inputs

| Name | Description | Type | Default | Required |
| ---- | ----------- | ---- | ------- | :------: |
| active | If false the environment is asleep: the schedule and the alarm-notification rule are disabled so a deliberately-empty ASG does not page anyone. With `canary_enabled = false` the external publisher must also stop sending SiteUp. Re-enabling sends one RECOVERED notice once the site is back. | `bool` | n/a | yes |
| alert\_email | Email address that receives DOWN/RECOVERED notices. Confirm the SNS subscription email after the first apply. | `string` | n/a | yes |
| asg\_name | Auto Scaling Group name. Used to look up the replacement instance after an outage. | `string` | n/a | yes |
| metric\_namespace | CloudWatch namespace the canary publishes SiteUp and LatencyMs to. | `string` | n/a | yes |
| name\_prefix | Prefix for every resource name: <prefix>-availability, <prefix>-alerts, <prefix>-site-down, and the /<prefix>/ SSM and log-group paths. Also the email subject tag. | `string` | n/a | yes |
| primary\_domain | Apex domain serving the site. The canary probes https://<primary\_domain>/. | `string` | n/a | yes |
| alarm\_publishers | Names of CloudWatch alarms allowed to publish to the alerts topic. | `list(string)` | `[]` | no |
| canary\_enabled | If false, an external publisher sends one SiteUp sample per calendar minute, timestamped to that minute, and the Lambda runs no probe: its schedule writes SiteUp = 0 for each minute the publisher missed, so a silent publisher counts as down. | `bool` | `true` | no |
| codedeploy | Optional CodeDeploy change source: the deployment-change rule and the deploy cause-attribution query. deliberate\_creators are the creator values that count as a deliberate deploy. | ```object({ app_name = string deployment_group_name = string deliberate_creators = list(string) })``` | `null` | no |
| latency\_metric\_enabled | If false the probe publishes SiteUp only, saving LatencyMs's 0.30 USD a month. The status module's latency figures and the host-alarms dashboard read LatencyMs and go empty without it, so set false only for a site that has neither. | `bool` | `true` | no |
| markers | Optional SSM parameters holding the writers' cause-attribution markers, keyed rightsize, health\_watchdog, backup\_snapshot or ami\_refresh. Read by the availability Lambda. | ```map(object({ name = string arn = string }))``` | `{}` | no |
| planned\_causes | Outage causes recorded as planned, which the status page leaves out of its uptime series. Any of rightsize, deploy, instance-refresh, capacity-change and backup. Null plans every one of them; empty counts every outage. | `list(string)` | `null` | no |
| site\_down\_alarm | When the site-down alarm fires: datapoints\_to\_alarm bad minutes within the last evaluation\_periods. The default 2 of 3 ignores a one-minute blip; 1 of 3 alarms on any bad minute. | ```object({ evaluation_periods = optional(number, 3) datapoints_to_alarm = optional(number, 2) })``` | `{}` | no |

## Outputs

| Name | Description |
| ---- | ----------- |
| availability\_function\_arn | ARN of the availability Lambda. |
| availability\_function\_name | Name of the availability Lambda. |
| episodes\_log\_group\_arn | ARN of the episodes log group. |
| episodes\_log\_group\_name | Log group holding the outage episodes and the change log. |
| site\_down\_alarm\_name | Name of the site-down CloudWatch alarm. |
| sns\_topic\_arn | ARN of the alerts topic. |
| sns\_topic\_name | Name of the alerts topic. |
| spot\_interruptions\_log\_group\_name | Log group holding raw Spot interruption warnings. |
<!-- END_TF_DOCS -->
