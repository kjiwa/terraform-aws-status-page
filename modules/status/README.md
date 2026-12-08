# status

Lambda JSON API, S3-hosted single-file shell, origin and behavior specs.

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
| [aws_cloudfront_function.status_rewrite](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_function) | resource |
| [aws_cloudfront_origin_access_control.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_access_control) | resource |
| [aws_cloudfront_origin_access_control.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_access_control) | resource |
| [aws_cloudfront_origin_request_policy.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_request_policy) | resource |
| [aws_cloudwatch_log_group.status_lambda](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_iam_role.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role_policy.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_iam_role_policy.status_plugin](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_lambda_function.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function) | resource |
| [aws_lambda_function_url.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function_url) | resource |
| [aws_lambda_permission.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_lambda_permission.status_invoke_function](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_s3_bucket.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket) | resource |
| [aws_s3_bucket_policy.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_policy) | resource |
| [aws_s3_bucket_public_access_block.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_public_access_block) | resource |
| [aws_s3_bucket_server_side_encryption_configuration.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_server_side_encryption_configuration) | resource |
| [aws_s3_bucket_versioning.status_assets](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_versioning) | resource |
| [aws_s3_object.status_config](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.status_fonts](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.status_icon](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.status_shell](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.status_suite_css](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [archive_file.status](https://registry.terraform.io/providers/hashicorp/archive/latest/docs/data-sources/file) | data source |
| [aws_caller_identity.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/caller_identity) | data source |
| [aws_iam_policy_document.lambda_assume](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.status](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.status_assets_read](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_partition.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/partition) | data source |
| [aws_region.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/region) | data source |

## Inputs

| Name | Description | Type | Default | Required |
| ---- | ----------- | ---- | ------- | :------: |
| asg\_name | Auto Scaling Group name, looked up to find the running instance for the host and image panels. | `string` | n/a | yes |
| auth\_header | Request header carrying the caller's token, the only header CloudFront forwards to the Lambda; it cannot be Authorization because OAC overwrites that with its SigV4 signature. | `string` | n/a | yes |
| bucket\_name | Globally unique name of the S3 bucket holding the page shell and config.js. | `string` | n/a | yes |
| config\_js | Full content of <path\_prefix>/config.js, the per-deployment shell configuration (auth header, token key, sign-in URL, disabled panels). | `string` | n/a | yes |
| distribution\_arn | ARN of the consumer's CloudFront distribution, allowed to read the shell bucket and invoke the Lambda. | `string` | n/a | yes |
| episodes\_log\_group | Name of the availability recorder's episodes log group (streams episodes and changes). | `string` | n/a | yes |
| name\_prefix | Prefix for every resource name: <name\_prefix>-status, -status-assets, -status-index-rewrite. | `string` | n/a | yes |
| plugin\_dir | Directory whose top-level *.py files are packaged next to status.py; it must contain plugin.py. | `string` | n/a | yes |
| siteup\_metric\_namespace | CloudWatch namespace of the availability recorder's SiteUp metric. | `string` | n/a | yes |
| spot\_interruptions\_log\_group | Name of the availability recorder's Spot interruption log group. | `string` | n/a | yes |
| backup | AWS Backup facts for the backups panel (all reported as-is except vault\_name and the ARNs, which scope IAM); null disables the panel and its IAM. | ```object({ vault_name = string mode = optional(string) schedule = optional(string) retention_days = optional(number) resource_count = optional(number) remote_retention_days = optional(number) region = optional(string) copy_vault_arn = optional(string) dest_reader_role_arn = optional(string) })``` | `null` | no |
| bedrock | Bedrock model and limits shown on the Bedrock panel, which reports 30-day token counts from the region's AWS/Bedrock metrics; null disables the panel. | ```object({ region = string model_id = string max_requests = optional(number) max_tokens = optional(number) max_context_length = optional(number) })``` | `null` | no |
| codedeploy | CodeDeploy, CodePipeline and ECR names for the deployment panel and its IAM read grants; null disables the panel and the grants. | ```object({ app_name = string deployment_group_name = string pipeline_name = string ecr_repository_name = string ecr_repository_arn = string deliberate_creators = optional(list(string), []) })``` | `null` | no |
| cost | Enables the cost panel (Cost Explorer bills $0.01 per uncached request) with this monthly budget in USD shown for context; null disables the panel and its IAM. | ```object({ monthly_budget_usd = number })``` | `null` | no |
| ebs\_volume\_id | EBS data volume ID read for the storage panel; null omits the volume. | `string` | `null` | no |
| fonts | Web fonts served from <path\_prefix>/fonts/ and declared on the page (list of objects); config.js names the family in theme().tokens.font. Each adds a behavior to the behaviors output. | ```list(object({ family = string weight = number woff2_base64 = string }))``` | `[]` | no |
| host\_metrics | Enables the host metrics panel, reading custom metrics the instance publishes; volume\_metrics switches the Storage panel to exact byte metrics. Null disables the panel. | ```object({ volume_metrics = optional(bool, false) })``` | `null` | no |
| icon\_svg | SVG markup served as the status page favicon; null serves an empty icon. | `string` | `null` | no |
| log\_retention\_days | Retention in days of the Lambda's log group. | `number` | `30` | no |
| path\_prefix | URL path the page is served under on the consumer's distribution; the Lambda routes <path\_prefix>/data, /series and /public. | `string` | `"/status"` | no |
| plugin\_environment | Extra Lambda environment variables for the plugin; keys the module sets itself (PATH\_PREFIX, ASG\_NAME, ...) always win. | `map(string)` | `{}` | no |
| plugin\_policy\_json | IAM policy document JSON attached to the Lambda role as an extra inline policy for the plugin's own AWS calls; null attaches nothing. | `string` | `null` | no |
| public\_reliability | Whether <path\_prefix>/public serves the redacted reliability and incidents panels unauthenticated; also adds the public behavior to the behaviors output. | `bool` | `false` | no |
| reserved\_concurrency | Lambda reserved concurrency; keep it well below the account pool so a request flood cannot throttle other functions such as the availability canary. | `number` | `10` | no |
| source\_repo | GitHub owner/repo id (not a URL) the deployment pipeline builds from, shown beside each deployment's commit; null hides the link. | `string` | `null` | no |
| spot\_enabled | Whether the fleet runs on Spot, so the Spot panel shows even before the first reclaim. | `bool` | `false` | no |
| storage\_bucket\_name | S3 bucket whose BucketSizeBytes and NumberOfObjects metrics the storage panel reads; null omits it. | `string` | `null` | no |
| suite\_css | The suite kit stylesheet served as <path\_prefix>/suite.css, which the page needs to draw the bar of a suite set in config.js; null serves none. | `string` | `null` | no |

## Outputs

| Name | Description |
| ---- | ----------- |
| behaviors | CloudFront ordered cache behaviors to attach, in order; origin\_request\_policy\_id and function\_arn are null when unused, rewrite is true exactly when function\_arn is set (known at plan time, unlike function\_arn), and GET, HEAD and OPTIONS suffice for allowed\_methods. |
| function\_name | Status Lambda function name. |
| function\_url | Status Lambda Function URL (https://<id>.lambda-url.<region>.on.aws/). |
| origins | CloudFront origins to attach: the shell S3 bucket (OAC) and the Lambda Function URL (OAC, custom\_origin true: attach an HTTPS-only custom\_origin\_config; domain without scheme or slash). |
| shell\_bucket\_name | Name of the S3 bucket holding the page shell and config.js. |
<!-- END_TF_DOCS -->
