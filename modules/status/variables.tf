variable "name_prefix" {
  description = "Prefix for every resource name: <name_prefix>-status, -status-assets, -status-index-rewrite."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]*$", var.name_prefix))
    error_message = "name_prefix must be lowercase letters, digits and hyphens, starting with a letter or digit, so it is valid in every resource name derived from it."
  }
}

variable "path_prefix" {
  description = "URL path the page is served under on the consumer's distribution; the Lambda routes <path_prefix>/data, /series and /public."
  type        = string
  default     = "/status"
  validation {
    condition     = can(regex("^/[A-Za-z0-9._~-]+(/[A-Za-z0-9._~-]+)*$", var.path_prefix))
    error_message = "path_prefix must start with exactly one slash, name at least one segment of letters, digits, dot, underscore, tilde or hyphen, and not end with a slash, for example /status: the prefix is written into JavaScript and a path pattern, where any other character breaks or widens them."
  }
}

variable "bucket_name" {
  description = "Globally unique name of the S3 bucket holding the page shell and config.js."
  type        = string
}

variable "plugin_dir" {
  description = "Directory whose top-level *.py files are packaged next to status.py; it must contain plugin.py."
  type        = string
  validation {
    condition     = fileexists("${var.plugin_dir}/plugin.py")
    error_message = "plugin_dir must contain plugin.py, because the Lambda imports the module named plugin at start-up."
  }
}

variable "plugin_environment" {
  description = "Extra Lambda environment variables for the plugin; keys the module sets itself (PATH_PREFIX, ASG_NAME, ...) always win."
  type        = map(string)
  default     = {}
}

variable "plugin_policy_json" {
  description = "IAM policy document JSON attached to the Lambda role as an extra inline policy for the plugin's own AWS calls; null attaches nothing."
  type        = string
  default     = null
}

variable "config_js" {
  description = "Full content of <path_prefix>/config.js, the per-deployment shell configuration (auth header, token key, sign-in URL, disabled panels)."
  type        = string
}

variable "icon_svg" {
  description = "SVG markup served as the status page favicon; null serves an empty icon."
  type        = string
  default     = null
}

variable "suite_css" {
  description = "The suite kit stylesheet served as <path_prefix>/suite.css, which the page needs to draw the bar of a suite set in config.js; null serves none."
  type        = string
  default     = null

  validation {
    condition     = var.suite_css == null || startswith(var.suite_css, "/* suite-kit 1 */")
    error_message = "suite_css must start with the line /* suite-kit 1 */, because the page styles its bar with the kit's version 1 markup and any other version would render it wrongly."
  }
}

variable "fonts" {
  description = "Web fonts served from <path_prefix>/fonts/ and declared on the page (list of objects); config.js names the family in theme().tokens.font. Each adds a behavior to the behaviors output."
  type = list(object({
    family       = string
    weight       = number
    woff2_base64 = string
  }))
  default  = []
  nullable = false

  validation {
    condition     = alltrue([for font in var.fonts : can(regex("^[A-Za-z0-9 ._-]{1,40}$", font.family))])
    error_message = "Every fonts family must be 1 to 40 letters, digits, spaces, dots, underscores and hyphens, because it is written into a stylesheet and a file name."
  }

  validation {
    condition     = alltrue([for font in var.fonts : contains([100, 200, 300, 400, 500, 600, 700, 800, 900], font.weight)])
    error_message = "Every fonts weight must be a multiple of 100 from 100 to 900, because each file declares one static weight."
  }

  validation {
    condition     = alltrue([for font in var.fonts : can(regex("^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$", font.woff2_base64)) && length(font.woff2_base64) > 0])
    error_message = "Every fonts woff2_base64 must be non-empty valid base64, because it is uploaded as the file's bytes."
  }

  validation {
    condition     = length(distinct([for font in var.fonts : "${replace(lower(font.family), "/[^a-z0-9]+/", "-")}-${font.weight}"])) == length(var.fonts)
    error_message = "No two fonts entries may share a family and weight, because they would be served from the same file."
  }
}

variable "auth_header" {
  description = "Request header carrying the caller's token, the only header CloudFront forwards to the Lambda; it cannot be Authorization because OAC overwrites that with its SigV4 signature."
  type        = string
}

variable "distribution_arn" {
  description = "ARN of the consumer's CloudFront distribution, allowed to read the shell bucket and invoke the Lambda."
  type        = string
}

variable "asg_name" {
  description = "Auto Scaling Group name, looked up to find the running instance for the host and image panels."
  type        = string
}

variable "episodes_log_group" {
  description = "Name of the availability recorder's episodes log group (streams episodes and changes)."
  type        = string
}

variable "spot_interruptions_log_group" {
  description = "Name of the availability recorder's Spot interruption log group."
  type        = string
}

variable "siteup_metric_namespace" {
  description = "CloudWatch namespace of the availability recorder's SiteUp metric."
  type        = string
}

variable "source_repo" {
  description = "GitHub owner/repo id (not a URL) the deployment pipeline builds from, shown beside each deployment's commit; null hides the link."
  type        = string
  default     = null
}

variable "spot_enabled" {
  description = "Whether the fleet runs on Spot, so the Spot panel shows even before the first reclaim."
  type        = bool
  default     = false
}

variable "public_reliability" {
  description = "Whether <path_prefix>/public serves the redacted reliability and incidents panels unauthenticated; also adds the public behavior to the behaviors output."
  type        = bool
  default     = false
}

variable "ebs_volume_id" {
  description = "EBS data volume ID read for the storage panel; null omits the volume."
  type        = string
  default     = null
}

variable "storage_bucket_name" {
  description = "S3 bucket whose BucketSizeBytes and NumberOfObjects metrics the storage panel reads; null omits it."
  type        = string
  default     = null
}

variable "codedeploy" {
  description = "CodeDeploy, CodePipeline and ECR names for the deployment panel and its IAM read grants; null disables the panel and the grants."
  type = object({
    app_name              = string
    deployment_group_name = string
    pipeline_name         = string
    ecr_repository_name   = string
    ecr_repository_arn    = string
    deliberate_creators   = optional(list(string), [])
  })
  default = null
}

variable "backup" {
  description = "AWS Backup facts for the backups panel (all reported as-is except vault_name and the ARNs, which scope IAM); null disables the panel and its IAM."
  type = object({
    vault_name            = string
    mode                  = optional(string)
    schedule              = optional(string)
    retention_days        = optional(number)
    resource_count        = optional(number)
    remote_retention_days = optional(number)
    region                = optional(string)
    copy_vault_arn        = optional(string)
    dest_reader_role_arn  = optional(string)
  })
  default = null

  validation {
    condition     = try(var.backup.copy_vault_arn, null) != "" && try(var.backup.dest_reader_role_arn, null) != ""
    error_message = "backup.copy_vault_arn and backup.dest_reader_role_arn each become an IAM resource, which an empty string cannot be: omit them or pass null."
  }
}

variable "bedrock" {
  description = "Bedrock model and limits shown on the Bedrock panel, which reports 30-day token counts from the region's AWS/Bedrock metrics; null disables the panel."
  type = object({
    region             = string
    model_id           = string
    max_requests       = optional(number)
    max_tokens         = optional(number)
    max_context_length = optional(number)
  })
  default = null
}

variable "cost" {
  description = "Enables the cost panel (Cost Explorer bills $0.01 per uncached request) with this monthly budget in USD shown for context; null disables the panel and its IAM."
  type = object({
    monthly_budget_usd = number
  })
  default = null
}

variable "host_metrics" {
  description = "Enables the host metrics panel, reading custom metrics the instance publishes; volume_metrics switches the Storage panel to exact byte metrics. Null disables the panel."
  type = object({
    volume_metrics = optional(bool, false)
  })
  default = null
}

variable "log_retention_days" {
  description = "Retention in days of the Lambda's log group."
  type        = number
  default     = 30
}

variable "reserved_concurrency" {
  description = "Lambda reserved concurrency; keep it well below the account pool so a request flood cannot throttle other functions such as the availability canary."
  type        = number
  default     = 10
}
