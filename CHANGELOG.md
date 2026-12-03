# Changelog

## v0.12.0

### Added

- `modules/availability`: `handle_interruption` logs each enriched Spot warning marker (`id`, `type`, `az`, `launched`, `time`) to a `warnings` stream in the Spot interruptions log group.
- `modules/status`: `interruptions()` enriches each Spot warning with `az`, `type`, `launched`, `outage_s` (matched by `old_instance.id`), and `paired` (another warning within 600 s). The public `/public` allowlist for `interruptions` keeps `time`, `outage_s`, and `paired`.
- Status page Spot section: adds a collapsed "Reclaim warnings" disclosure table listing Warning (UTC), Pool (operator only), Outage (`none` or formatted duration), and a `paired` badge, with a caption naming the scope.

### Upgrade

- No breaking changes. `modules/availability` adds `logs:PutLogEvents` on the Spot interruptions log group and creates the `warnings` log stream.

## v0.11.0

### Changed

- `changes[]` replaces `outage` (episode overlap) with `down_s` (number or `null`), measuring `SiteUp` downtime across each change's window (`[at - duration_s - 90 s, at + 90 s]`) at 60 s resolution under 15 days and 300 s under 63 days, in one `GetMetricData` call per period. Older or unmeasured changes report `null`.
- The Changes table replaces the `Outage` column with `Downtime` (`none`, formatted bad badge, or `—`) and adds a caption naming the measurement and retention scope.
- The Incidents card adds a caption explaining that it lists outages long enough to raise the site-down alarm, while shorter dips appear on the Reliability strip and in Changes.
- `modules/availability` documents the `canary_enabled = false` publisher contract: one `SiteUp` sample per calendar minute, timestamped to that minute.

### Upgrade

- Consumers reading `changes[].outage` must switch to `changes[].down_s` (`0` for no measured downtime, positive seconds for downtime, `null` when older than 63 days or unmeasured).
- Consumers with `canary_enabled = false` should publish one `SiteUp` sample per calendar minute, timestamped to that minute, to avoid skipped-minute backfill zeroes.

## v0.10.0

### Added

- `icon_svg` (optional string, default `null`): SVG markup served at `<path_prefix>/icon.svg` and used as the page's favicon; `null` serves an empty SVG. The `behaviors` output gains a shell behavior for `<path_prefix>/icon.svg`, after `config.js`.

### Upgrade

- Optional, no action. Consumers that attach `behaviors` as given pick up the new route by bumping `?ref=v0.10.0`.

## v0.9.0

### Added

- The Machine image block shows the image's age, and "A newer image is adopted at the next replacement." when the ASG's launch templates (each mixed-instances override's own) name a different AMI than the running one. `image.images[]` gains optional `age_days` and `newer_image_pending`; the latter is `null` when a template cannot be resolved to an AMI id (an SSM parameter reference, a failed lookup).
- The Reliability panel shows "Median recovery, last 30 days" over episodes that started in that window, following the all/unplanned toggle, and is absent when none did.
- Captions name scope: CPU averages across the group's instances, memory averages what the instances report, Cost is account-wide through yesterday (UTC).
- Tests: an axe scan per theme at 393 and 1280 (`@axe-core/playwright`), a 44px touch-target check, per-scheme `theme-color`, and overflow checks at 393 and 1280 with every toggle on and off.

### Changed

- Dark colors are `light-dark()` values in one `:root` block; `data-theme` only sets `color-scheme`. Two `theme-color` metas, one per scheme, follow the page background, and the explicit scheme when one is chosen.
- Buttons, the sign-in link and disclosure summaries are at least 44px (`--sp-touch-min`).
- Default accent is `#0272b5` light and `#64b5f6` dark (links failed 4.5:1 on cards); default `--sp-warn` is `#b38700` in light (was 2.996:1 against the card, now 3.07:1).
- The page content sits in a `<main>`; the loading skeleton is `aria-busy`.
- Lifecycle and state enums read in words. Instance, AMI and volume ids sit in a closed "Identifiers" disclosure; several instances are headed `Instance 1`, `Instance 2`, and root volumes `Root volume 1`, `Root volume 2`.

### Upgrade

- The status Lambda role gains `ec2:DescribeLaunchTemplateVersions` (read-only, no resource scoping). Consumers pick it up by bumping `?ref=v0.9.0`; without the grant the new fields are `null` and nothing else changes.

## v0.8.0

### Changed

- The `/data` payload describes every ASG instance, not one. `host.instance` is now `host.instances` (oldest launch first, each with the ASG `state`, such as `Pending:Wait` during a handoff); `image` is now `{ images: [...] }`, one entry per distinct AMI with its `architecture`; `storage.volumes` lists every instance's root volume, each carrying its `instance_id` (`null` for the data volume). The Host, Machine image and Storage panels render one block per instance, AMI and root volume. A single instance renders as before.
- `modules/availability` keeps Spot warnings per instance id, so a second warning no longer erases the first, and attributes an outage to the warning of the instance that left the ASG. `current_asg_instance` takes the newest launch, so `new_instance` is the replacement even when a surviving instance is listed first. Episode records still carry one `old_instance` and one `new_instance`.
- A warned instance still `InService` counts as departed for 5 minutes after its warning, so an alarm firing inside the 2-minute warning window is still attributed to the reclaim. When the ASG lookup fails, the recovery email still names the most recent warning but deletes none. Instance blocks on the Host panel are headed `Instance <id>` when there are several, and instances launched together sort by id.

### Upgrade

- A Spot warning recorded by v0.7.x and not yet attributed is ignored once; the outage it was for is then attributed by the other checks.
- Consumers reading `host.instance`, `image.id` or the availability state's `last_interruption` must follow the new shape.

## v0.7.2

### Changed

- Web build dependencies updated: preact 11.2.0, jsdom 31, vite 8.3.8, prettier 3.10, typescript-eslint 8.72.2, Playwright 1.65. The shipped `status.html` is rebuilt; no module input or output changes.

## v0.7.1

### Fixed

- A partial reliability cell with no `expected_samples` read "(in progress, N/null checks)" in the strip readout. It now reads "(in progress, N checks)".

## v0.7.0

### Added

- `modules/availability` takes `site_down_alarm` (`evaluation_periods = 3`, `datapoints_to_alarm = 2` by default, so today's alarm). `{ datapoints_to_alarm = 1 }` alarms on any bad minute.

### Changed

- With `canary_enabled = false`, the per-minute schedule runs a backfill: for the minute two behind now it writes `SiteUp = 0` if the publisher sent nothing. A silent publisher now alarms, about 3 minutes after it stops, and counts against uptime like a failing probe. CloudWatch ignores `treat_missing_data` while enough real datapoints exist in its evaluation range, so a short silence never alarmed before.
- The schedule rule, target and permission are no longer count-gated and are named `schedule`.

### Upgrade

- Applying replaces the schedule rule and the Lambda permission (the rule is now named `<name_prefix>-availability-schedule`). `moved` blocks keep the state; nothing else changes. With `canary_enabled = true` behavior is unchanged.

## v0.6.0

### Added

- `modules/availability` takes `planned_causes` (default: rightsize, deploy, instance-refresh, capacity-change, backup). Episodes with a listed cause are recorded as planned and left out of the status page's uptime series. An empty list counts every outage.

### Upgrade

- No action. The default keeps today's behavior.

## v0.5.0

### Fixed

- A publisher that goes silent when down (a heartbeat with no canary) now records the whole outage: the minutes with no datapoint count as down. Before, an episode began at the first explicit zero, so a 26-minute outage was recorded as one minute.
- The RECOVERED email sent when no outage was recorded no longer claims the environment slept; it says no outage was recorded, with both possible reasons.

### Changed

- The status page omits the Data volume and Media columns of the Storage card, and the Commit and Base rows of the machine image, when the payload has no value for them, instead of showing dashes.

### Upgrade

- No action.

## v0.4.0

### Added

- `modules/availability` takes `canary_enabled` (default `true`). With `false`, the canary rule, target and permission are not created and the Lambda ignores scheduled events, so an external publisher can send `SiteUp` every minute. The `site_down` alarm still treats silence as down; its description names the heartbeat.

### Upgrade

- No action. Terraform maps the existing canary resources to index `[0]` without a `moved` block (checked with `terraform plan`: no changes).

## v0.3.2

### Fixed

- The cost panel no longer calls Cost Explorer on the 1st of the month, when the period would be empty and Cost Explorer rejects it; it reports a zero month-to-date until the 2nd.
- `modules/availability` reads the cause markers through `tolerant()`. An unreadable or non-JSON marker no longer loses the DOWN email or misfiles the outage as a wake. The RECOVERED email's ASG instance and last-activity lookups degrade to absent the same way.
- `modules/host-alarms`: the recent-episodes dashboard table and the `downtime-by-cause` and `outage-episodes` saved queries filter to the `episodes` stream, so change-log lines no longer count as outages.

## v0.3.1

### Fixed

- The Spot recovery split times a reclaim from the interruption warning. Capacity wait read 0 whenever the drain launched the replacement before the first failed probe, and launch-to-serving exceeded the outage. The page derives both segments from `old_instance.time`, `new_instance.launched` and `ended`, so earlier episodes count without a backfill. The RECOVERED email prints the same two segments for every Spot reclaim.

### Changed

- `capacity_wait_s` on a spot-reclaim episode is measured from the interruption warning from this release; other causes still measure from the outage start. The page no longer reads the stored `capacity_wait_s` and `boot_to_serve_s`.

## v0.3.0

### Added

- `modules/host-alarms`: AWS Backup failure alert, data-volume disk alarm, availability dashboard and saved Logs Insights queries, named from `name_prefix` and reading `metric_namespace`. The disk alarm notifies on alarm and on OK, reads either `DiskUsedPercent` or, with `volume_metrics_enabled`, the `DiskUsedBytes`/`DiskTotalBytes` pair for `Mount=data`, and takes `disk_alarm_used_percent` and `disk_alarm_period_seconds`. `root_disk_alarm_enabled` adds a second alarm on `Mount=root` when volume metrics are on. The `alarm_names` output feeds `modules/availability`'s `alarm_publishers` without a dependency cycle.

### Changed

- Build tooling: `minimatch` is overridden to 11.0.1 (GHSA-g3hv-75wg-m249, dev scope) and `preact` and the other npm group dependencies are bumped; `modules/status/dist` is rebuilt.

### Upgrade

- A consumer adopting `modules/host-alarms` moves its backup-failure rule and target, `disk_used` alarm, dashboard and three query definitions with `moved` blocks; resource labels match.

## v0.2.0

### Added

- `config.js` `theme()` may return `tokens`, an object of color overrides keyed by `surface`, `card`, `on-surface`, `muted`, `border`, `secondary`, `on-secondary`, `good`, `warn`, `bad`, `gray`, `chart-1`, `chart-2`, `chart-3`, `chart-2-tint` and `chart-track`. Unknown keys and values `CSS.supports('color', v)` rejects are dropped. Tokens apply after `primary`, so `tokens.secondary` wins. A consumer returns the set that matches the `scheme` it returns.

### Changed

- `theme()` results gain a `tokens` field (`null` when absent). A consumer that returns only `scheme` and `primary` is unaffected.

## v0.1.2

### Changed

- `modules/status`: `bedrock.max_requests`, `max_tokens` and `max_context_length` are optional; the panel shows a dash for an omitted limit.

## v0.1.1

### Added

- `modules/status`: `behaviors[].rewrite` and `origins[].custom_origin` flags, known at plan time, so a consumer attaches the rewrite function and the Lambda origin's custom origin config without comparing apply-time values.

## v0.1.0

### Added

- `modules/availability`: per-minute canary, outage episodes, change log, Spot interruption capture, and DOWN/RECOVERED notifications, named from `name_prefix`.
- `modules/status`: status Lambda, shell bucket, and CloudFront origin and behavior specs for a consumer's distribution. A consumer supplies `plugin.py` (`authenticate`, `sections`) and `config_js`.
- Single-file status shell committed at `modules/status/dist/status.html`.
- Payload JSON schema with generated TypeScript types.
