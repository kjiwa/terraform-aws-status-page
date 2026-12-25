variable "name_prefix" {
  description = "Prefix for every resource name: <prefix>-availability, <prefix>-alerts, <prefix>-site-down, and the /<prefix>/ SSM and log-group paths. Also the email subject tag."
  type        = string
}

variable "metric_namespace" {
  description = "CloudWatch namespace the canary publishes SiteUp and LatencyMs to."
  type        = string
}

variable "primary_domain" {
  description = "Apex domain serving the site. The canary probes https://<primary_domain>/."
  type        = string
}

variable "asg_name" {
  description = "Auto Scaling Group name. Used to look up the replacement instance after an outage."
  type        = string
}

variable "alert_email" {
  description = "Email address that receives DOWN/RECOVERED notices. Confirm the SNS subscription email after the first apply."
  type        = string
}

variable "canary_enabled" {
  description = "If false, an external publisher sends one SiteUp sample per calendar minute, timestamped to that minute, and the Lambda runs no probe: its schedule writes SiteUp = 0 for each minute the publisher missed, so a silent publisher counts as down."
  type        = bool
  default     = true
}

variable "latency_metric_enabled" {
  description = "If false the probe publishes SiteUp only, saving LatencyMs's 0.30 USD a month. The status module's latency figures and the host-alarms dashboard read LatencyMs and go empty without it, so set false only for a site that has neither."
  type        = bool
  default     = true
}

variable "planned_causes" {
  description = "Outage causes recorded as planned, which the status page leaves out of its uptime series. Any of rightsize, deploy, instance-refresh, capacity-change and backup. Null plans every one of them; empty counts every outage."
  type        = list(string)
  default     = null

  validation {
    condition     = alltrue([for cause in coalesce(var.planned_causes, []) : contains(local.deliberate_causes, cause)])
    error_message = "planned_causes may hold only ${join(", ", local.deliberate_causes)}, the causes the availability function can attribute as deliberate."
  }
}

variable "site_down_alarm" {
  description = "When the site-down alarm fires: datapoints_to_alarm bad minutes within the last evaluation_periods. The default 2 of 3 ignores a one-minute blip; 1 of 3 alarms on any bad minute."
  type = object({
    evaluation_periods  = optional(number, 3)
    datapoints_to_alarm = optional(number, 2)
  })
  default = {}

  validation {
    condition = (
      floor(var.site_down_alarm.evaluation_periods) == var.site_down_alarm.evaluation_periods &&
      floor(var.site_down_alarm.datapoints_to_alarm) == var.site_down_alarm.datapoints_to_alarm &&
      var.site_down_alarm.datapoints_to_alarm >= 1 &&
      var.site_down_alarm.datapoints_to_alarm <= var.site_down_alarm.evaluation_periods
    )
    error_message = "evaluation_periods and datapoints_to_alarm must be whole numbers with 1 <= datapoints_to_alarm <= evaluation_periods."
  }
}

variable "active" {
  description = "If false the environment is asleep: the schedule and the alarm-notification rule are disabled so a deliberately-empty ASG does not page anyone. With `canary_enabled = false` the external publisher must also stop sending SiteUp. Re-enabling sends one RECOVERED notice once the site is back."
  type        = bool
}

variable "codedeploy" {
  description = "Optional CodeDeploy change source: the deployment-change rule and the deploy cause-attribution query. deliberate_creators are the creator values that count as a deliberate deploy."
  type = object({
    app_name              = string
    deployment_group_name = string
    deliberate_creators   = list(string)
  })
  default = null
}

variable "markers" {
  description = "Optional SSM parameters holding the writers' cause-attribution markers, keyed rightsize, health_watchdog, backup_snapshot or ami_refresh. Read by the availability Lambda."
  type = map(object({
    name = string
    arn  = string
  }))
  default  = {}
  nullable = false

  validation {
    condition     = alltrue([for key in keys(var.markers) : contains(["rightsize", "health_watchdog", "backup_snapshot", "ami_refresh"], key)])
    error_message = "markers may be keyed only rightsize, health_watchdog, backup_snapshot and ami_refresh, the markers the availability function reads."
  }

  validation {
    condition     = alltrue([for marker in values(var.markers) : marker != null])
    error_message = "A markers entry may not be null, because its name and ARN reach the function and its policy: omit the key of a marker nothing writes."
  }
}

variable "alarm_publishers" {
  description = "Names of CloudWatch alarms allowed to publish to the alerts topic."
  type        = list(string)
  default     = []
}
