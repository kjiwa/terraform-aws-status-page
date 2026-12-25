# host-alarms

Backup-failure alert, disk alarms, saved queries and an optional availability dashboard.

<!-- BEGIN_TF_DOCS -->
## Requirements

| Name | Version |
| ---- | ------- |
| terraform | >= 1.15 |
| aws | >= 6.45 |

## Resources

| Name | Type |
| ---- | ---- |
| [aws_cloudwatch_dashboard.availability](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_dashboard) | resource |
| [aws_cloudwatch_event_rule.backup_failure](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_rule) | resource |
| [aws_cloudwatch_event_target.backup_failure](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_event_target) | resource |
| [aws_cloudwatch_metric_alarm.disk_root_used](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.disk_used](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_query_definition.downtime_by_cause](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_query_definition) | resource |
| [aws_cloudwatch_query_definition.episodes](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_query_definition) | resource |
| [aws_cloudwatch_query_definition.interruptions_per_week](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_query_definition) | resource |
| [aws_region.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/region) | data source |

## Inputs

| Name | Description | Type | Default | Required |
| ---- | ----------- | ---- | ------- | :------: |
| alarm\_topic\_arn | SNS topic that receives backup failures and disk alarm transitions, normally modules/availability's sns\_topic\_arn. Its policy must allow events.amazonaws.com to publish, or backup failure events are dropped without an error. | `string` | n/a | yes |
| backup\_enabled | Whether AWS Backup is running. Gates the backup-failure alert rule. | `bool` | n/a | yes |
| episodes\_log\_group\_name | Log group holding the outage episodes, from modules/availability. Read by the dashboard and the saved queries. | `string` | n/a | yes |
| metric\_namespace | CloudWatch namespace the canary and the host publisher write to. The dashboard reads SiteUp and LatencyMs from it and the disk alarms read the disk metrics from it. | `string` | n/a | yes |
| name\_prefix | Prefix for every resource name: <prefix>-backup-failure, <prefix>-availability, <prefix>-disk-used, <prefix>-disk-root-used, and the <prefix>/ saved query names. | `string` | n/a | yes |
| spot\_interruptions\_log\_group\_name | Log group holding raw Spot interruption warnings, from modules/availability. Read by the dashboard and the saved queries. | `string` | n/a | yes |
| dashboard\_enabled | Whether to create the <prefix>-availability CloudWatch dashboard: availability, outages, canary latency, Spot interruptions and recent episodes. A dashboard beyond the account's, or organization's, free three is billed per month. | `bool` | `false` | no |
| disk\_alarm\_period\_seconds | Evaluation period of the disk alarms. Set it to at least twice the publish interval so a drifting timer never leaves an empty bucket. | `number` | `900` | no |
| disk\_alarm\_used\_percent | Used-space percentage above which the disk alarms fire. | `number` | `85` | no |
| host\_metrics\_enabled | Whether the instance publishes disk metrics to metric\_namespace. Gates every disk alarm. | `bool` | `true` | no |
| root\_disk\_alarm\_enabled | Whether to add a second alarm on the Mount=root series. Requires volume\_metrics\_enabled; DiskUsedPercent has no per-mount series. | `bool` | `false` | no |
| volume\_metrics\_enabled | Whether the instance publishes the DiskUsedBytes/DiskTotalBytes pair, dimensioned by Mount, instead of DiskUsedPercent. Selects the disk alarm's metric source and, because the pair can be silent while the host sleeps, makes missing data ignored rather than not breaching. | `bool` | `false` | no |

## Outputs

| Name | Description |
| ---- | ----------- |
| alarm\_names | Names of the disk alarms this module creates. Derived from inputs only, so a consumer can pass them to modules/availability's alarm\_publishers without a dependency cycle. |
<!-- END_TF_DOCS -->
