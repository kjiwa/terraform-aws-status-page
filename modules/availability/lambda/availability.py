"""Availability monitor for the monitored site. One function, four event sources:

1. EventBridge schedule (every minute): probe the site end-to-end through
   CloudFront and publish the SiteUp metric, unconditionally, and
   LatencyMs when enabled -- see probe(). The site_down alarm is the single
   source of truth for "down"; it watches SiteUp (alerts.tf).
2. EC2 Spot Instance Interruption Warning: enrich with instance details and
   stash in the SSM state parameter so the next outage can be attributed to
   the reclaim. No email here; the DOWN email carries the cause.
3. CloudWatch Alarm State Change (ALARM/OK): send DOWN / RECOVERED emails and
   append one JSON line per completed outage to the episodes log group for
   Logs Insights aggregation.
4. CodeDeploy deployment and Auto Scaling instance-refresh completion events:
   append one JSON line per deliberate change to the `changes` stream of the
   same log group, whether or not the site went down (see handle_deployment()
   and handle_instance_refresh()). The status Lambda derives whether a change
   caused an outage by overlapping it with the episodes, and collapses a
   redelivered event to one record by id.

Outage edges (start and recovery) come from the same per-minute metric the
alarm is actually watching (SiteUp), not the alarm state-change event: the
first failing datapoint, and the first passing datapoint after the last
failing one. This is probe-resolution (~1 min) and free of the alarm's
evaluation lag, which otherwise pushes both the DOWN "since" and the RECOVERED
time ~2 min late. The alarm event still triggers the emails and gates
detection, so outages shorter than its threshold (~2 min) remain invisible by
design. If the metric query fails or has no datapoint for an edge, that edge
falls back to the alarm timestamp (logged, email still sent).

Cause attribution (classify_cause()) tries an ordered list of checks and
takes the first match, falling through to "unknown". The DOWN email carries
the cause as known at that moment; the episode is classified again at
RECOVERED, once every marker and AWS record up to the recovery exists, so the
episode's cause never depends on what was visible when the alarm fired:

  1. spot-reclaim     -- an EC2 Spot Interruption Warning (source #2 above)
                         landed shortly before the outage started.
  2. rightsize        -- the host's rightsize watchdog wrote its marker to a
                         dedicated SSM parameter while replacing the instance.
  3. health-watchdog  -- same idea: the host's health watchdog writes its
                         marker while marking the instance Unhealthy over a
                         dead app.
  4. backup           -- the host's backup snapshot wrote its marker just
                         before stopping the app.
  5. deploy           -- pulled, not pushed: a CodeDeploy deployment created by
                         a person or a rollback (DELIBERATE_DEPLOYMENT_CREATORS)
                         around the outage. Deployments the ASG creates for
                         every launched instance are consequences, not causes.
  6. instance-refresh -- pulled: the ASG's instance-refresh history. When the
                         ami_refresh marker names one of the matching
                         refreshes, the emails add its Reason line.
  7. capacity-change  -- pulled: an ASG scaling activity caused by a change of
                         desired capacity.
  8. health-replace   -- pulled: an ASG replacement of an unhealthy instance
                         that no watchdog marker explains.
  9. unknown          -- nothing matched.

Markers (1-4) are matched by MARKER_LEAD_BEFORE_OUTAGE_S or
MARKER_LEAD_AFTER_APP_STOPPED_S, whichever fits when the marker is written.
Pulled records (5-8) carry precise timestamps and match when they fall between
PULLED_ATTRIBUTION_WINDOW_S before the outage start and its end.

Every episode carries a `planned` boolean (see PLANNED_CAUSES), which the
status page reads to compute an uptime series that excludes planned
maintenance, plus capacity_wait_s, boot_to_serve_s, lifecycle, and spot_price
describing how the replacement instance came up. capacity_wait_s is timed from
the interruption warning for a spot-reclaim and from the outage start otherwise.
"""

import datetime
import itertools
import json
import os
import time
import urllib.error
import urllib.request

import boto3
from botocore.config import Config

SITE_URL = os.environ["SITE_URL"]
CANARY_ENABLED = os.environ["CANARY_ENABLED"] == "true"
LATENCY_METRIC_ENABLED = os.environ.get("LATENCY_METRIC_ENABLED", "true") == "true"
ASG_NAME = os.environ["ASG_NAME"]
SNS_TOPIC_ARN = os.environ["SNS_TOPIC_ARN"]
STATE_PARAM = os.environ["STATE_PARAM"]
EPISODES_LOG_GROUP = os.environ["EPISODES_LOG_GROUP"]
EPISODES_LOG_STREAM = os.environ["EPISODES_LOG_STREAM"]
CHANGES_LOG_STREAM = os.environ["CHANGES_LOG_STREAM"]
SPOT_INTERRUPTIONS_LOG_GROUP = os.environ["SPOT_INTERRUPTIONS_LOG_GROUP"]
SPOT_WARNINGS_LOG_STREAM = os.environ["SPOT_WARNINGS_LOG_STREAM"]
METRIC_NAMESPACE = os.environ["METRIC_NAMESPACE"]
NAME_PREFIX = os.environ["NAME_PREFIX"]
CODEDEPLOY_APP_NAME = os.environ["CODEDEPLOY_APP_NAME"]
CODEDEPLOY_DEPLOYMENT_GROUP = os.environ["CODEDEPLOY_DEPLOYMENT_GROUP"]
LAST_RIGHTSIZE_PARAM = os.environ["LAST_RIGHTSIZE_PARAM"]
LAST_HEALTH_WATCHDOG_PARAM = os.environ["LAST_HEALTH_WATCHDOG_PARAM"]
LAST_BACKUP_SNAPSHOT_PARAM = os.environ["LAST_BACKUP_SNAPSHOT_PARAM"]
REFRESH_REASON_PARAM = os.environ["REFRESH_REASON_PARAM"]
DELIBERATE_DEPLOYMENT_CREATORS = {
    c for c in os.environ["DELIBERATE_DEPLOYMENT_CREATORS"].split(",") if c
}

# `started` is the first failing probe floored to the minute, and each marker
# is written at a different point relative to the app stopping, so a marker is
# matched by lead = started - marker time. A marker written before the app
# stops (Spot warning, backup snapshot) leads the outage by up to the alarm and
# probe lag, and can trail the floored start by the floor. A marker written
# after the app stopped (rightsize after its drain, health watchdog after ten
# failed one-minute ticks) trails the outage by up to ~12 minutes and cannot
# lead it by more than the floor.
MARKER_FLOOR_S = 90
MARKER_LAG_S = 15 * 60
MARKER_LEAD_BEFORE_OUTAGE_S = (-MARKER_FLOOR_S, MARKER_LAG_S)
MARKER_LEAD_AFTER_APP_STOPPED_S = (-MARKER_LAG_S, MARKER_FLOOR_S)

# A Spot warning older than this can no longer match any outage; dropping it
# keeps the per-instance markers inside the state parameter's size limit.
INTERRUPTION_RETENTION_S = 24 * 60 * 60

# An instance is terminated within about two minutes of its Spot warning, so
# a warned instance still InService after this long carries a stale warning.
INTERRUPTION_WARNING_WINDOW_S = 5 * 60

# Pulled AWS records (deployments, instance refreshes, scaling activities)
# match from this long before the outage start to the outage end: the cause
# precedes the first failing probe by the canary/alarm lag, while a
# replacement can land anywhere inside the outage.
PULLED_ATTRIBUTION_WINDOW_S = 10 * 60

# Causes that represent a deliberate, self-inflicted interruption rather than
# an involuntary loss of capacity (comma-separated in the environment; see
# the planned_causes input). Stored on each episode as `planned`, which the
# status page reads as-is.
PLANNED_CAUSES = {c for c in os.environ["PLANNED_CAUSES"].split(",") if c}

# How far to widen the metric query around the alarm timestamps when hunting
# for the real edges. The alarm fires within ~3 min of the first failing probe
# and clears within ~3 min of the first passing one, so 4 min brackets both
# edges without reaching back into an unrelated earlier blip.
EDGE_PAD_S = 4 * 60

PROBE_TIMEOUT_S = 8

# Fragments of an ASG scaling activity's Cause (lower case). A desired-capacity
# change reads "...changing the desired capacity from X to Y"; a replacement
# of a failed instance reads "...an unhealthy instance needing to be replaced"
# on the launch, and names a health check on the termination.
DESIRED_CAPACITY_CAUSE = "changing the desired capacity"
UNHEALTHY_CAUSE = "health"
SCALING_ACTIVITY_PAGE = 100

# Terminal states only; in-flight states carry no outcome and write nothing.
SCHEDULED_DETAIL_TYPE = "Scheduled Event"
DEPLOYMENT_DETAIL_TYPE = "CodeDeploy Deployment State-change Notification"
DEPLOYMENT_OUTCOMES = {"SUCCESS": "succeeded", "FAILURE": "failed", "STOP": "stopped"}
REFRESH_DETAIL_PREFIX = "EC2 Auto Scaling Instance Refresh "
REFRESH_OUTCOMES = {
    "Succeeded": "succeeded",
    "Failed": "failed",
    "Cancelled": "cancelled",
    "Rollback Succeeded": "rollback-succeeded",
    "Rollback Failed": "rollback-failed",
}

# Bounds every AWS call: the botocore defaults (60s connect/read, 3 attempts)
# would let one hung call consume the Lambda's whole timeout.
BOTO_CONFIG = Config(
    connect_timeout=3, read_timeout=8, retries={"max_attempts": 2, "mode": "standard"}
)

cloudwatch = boto3.client("cloudwatch", config=BOTO_CONFIG)
ec2 = boto3.client("ec2", config=BOTO_CONFIG)
autoscaling = boto3.client("autoscaling", config=BOTO_CONFIG)
codedeploy = boto3.client("codedeploy", config=BOTO_CONFIG)
ssm = boto3.client("ssm", config=BOTO_CONFIG)
sns = boto3.client("sns", config=BOTO_CONFIG)
logs = boto3.client("logs", config=BOTO_CONFIG)


def handler(event, context):
    detail_type = event.get("detail-type", "")
    if detail_type == "EC2 Spot Instance Interruption Warning":
        handle_interruption(event)
    elif detail_type == "CloudWatch Alarm State Change":
        handle_alarm(event)
    elif detail_type == DEPLOYMENT_DETAIL_TYPE:
        handle_deployment(event)
    elif detail_type.startswith(REFRESH_DETAIL_PREFIX):
        handle_instance_refresh(event)
    elif detail_type == SCHEDULED_DETAIL_TYPE:
        probe() if CANARY_ENABLED else backfill()
    else:
        print(f"ignoring {detail_type or 'event'}")


# --- canary -------------------------------------------------------------------


def probe():
    """GET the site through CloudFront, exactly like a user. 2xx/3xx = up.

    CloudFront preserves the origin's real status on its custom error pages
    (response_code = error_code), which is what lets this end-to-end probe see
    an origin outage instead of a styled 200.
    """
    req = urllib.request.Request(
        SITE_URL, headers={"User-Agent": f"{NAME_PREFIX}-availability-canary"}
    )
    start = time.monotonic()
    up, code, err = 0, None, None
    try:
        with urllib.request.urlopen(req, timeout=PROBE_TIMEOUT_S) as resp:
            code = resp.status
            up = 1  # urlopen only returns for 2xx/3xx
    except urllib.error.HTTPError as e:
        code = e.code
    except Exception as e:  # DNS, TLS, timeout, connection refused
        err = f"{type(e).__name__}: {e}"
    latency_ms = (time.monotonic() - start) * 1000

    metrics = [{"MetricName": "SiteUp", "Value": up, "Unit": "None"}]
    if LATENCY_METRIC_ENABLED and code is not None:
        metrics.append(
            {"MetricName": "LatencyMs", "Value": latency_ms, "Unit": "Milliseconds"}
        )
    cloudwatch.put_metric_data(Namespace=METRIC_NAMESPACE, MetricData=metrics)

    print(
        json.dumps(
            {
                "probe": SITE_URL,
                "up": up,
                "code": code,
                "ms": round(latency_ms),
                "error": err,
            }
        )
    )


# --- heartbeat backfill -------------------------------------------------------

# The minute checked is this far behind now, so a heartbeat that arrives a
# little late is not mistaken for a missing one and the alarm's evaluation
# range still reaches the zero.
BACKFILL_LAG = datetime.timedelta(minutes=2)


def backfill(now=None):
    """Write SiteUp=0 for the minute two behind now if the publisher sent
    nothing for it. A publisher that is down is silent, and CloudWatch ignores
    missing data once enough real points exist in the evaluation range, so
    without an explicit zero a short outage neither alarms nor counts.
    """
    now = now or datetime.datetime.now(datetime.UTC)
    minute = now.replace(second=0, microsecond=0) - BACKFILL_LAG
    # Not GetMetricData, which bills every metric requested; this call counts
    # against CloudWatch's free API requests.
    result = cloudwatch.get_metric_statistics(
        Namespace=METRIC_NAMESPACE,
        MetricName="SiteUp",
        StartTime=minute,
        EndTime=minute + datetime.timedelta(minutes=1),
        Period=60,
        Statistics=["SampleCount"],
    )
    missing = not result["Datapoints"]
    if missing:
        cloudwatch.put_metric_data(
            Namespace=METRIC_NAMESPACE,
            MetricData=[
                {
                    "MetricName": "SiteUp",
                    "Value": 0,
                    "Unit": "None",
                    "Timestamp": minute,
                }
            ],
        )
    print(json.dumps({"backfill": iso(minute), "wrote_zero": missing}))


# --- spot interruption ----------------------------------------------------------


def handle_interruption(event):
    instance_id = event["detail"]["instance-id"]
    info = describe_instance(instance_id)
    marker = {"time": event["time"], **info}
    state = load_state()
    cutoff = parse_ts(event["time"]) - datetime.timedelta(
        seconds=INTERRUPTION_RETENTION_S
    )
    kept = {
        id_: m
        for id_, m in state.get("interruptions", {}).items()
        if parse_ts(m["time"]) >= cutoff
    }
    state["interruptions"] = {**kept, instance_id: marker}
    save_state(state)
    tolerant(
        "log_spot_warning",
        lambda: logs.put_log_events(
            logGroupName=SPOT_INTERRUPTIONS_LOG_GROUP,
            logStreamName=SPOT_WARNINGS_LOG_STREAM,
            logEvents=[
                {
                    "timestamp": int(parse_ts(event["time"]).timestamp() * 1000),
                    "message": json.dumps(marker),
                }
            ],
        ),
        None,
    )
    print(json.dumps({"interruption": marker}))


# --- change log -----------------------------------------------------------------


def handle_deployment(event):
    detail = event["detail"]
    outcome = DEPLOYMENT_OUTCOMES.get(detail["state"])
    if not outcome:
        return
    deployment_id = detail["deploymentId"]
    info = tolerant(
        "get_deployment",
        lambda: codedeploy.get_deployment(deploymentId=deployment_id)["deploymentInfo"],
        {},
    )
    write_change(
        event,
        kind="deploy",
        id=deployment_id,
        outcome=outcome,
        creator=info.get("creator"),
        started=info.get("createTime"),
        ended=info.get("completeTime"),
        description=info.get("description"),
    )


def handle_instance_refresh(event):
    outcome = REFRESH_OUTCOMES.get(
        event["detail-type"].removeprefix(REFRESH_DETAIL_PREFIX)
    )
    if not outcome:
        return
    refresh_id = event["detail"]["InstanceRefreshId"]
    refresh = describe_instance_refresh(refresh_id)
    write_change(
        event,
        kind="instance-refresh",
        id=refresh_id,
        outcome=outcome,
        creator=None,
        started=refresh.get("StartTime"),
        ended=refresh.get("EndTime"),
        description=refresh.get("StatusReason"),
    )


def describe_instance_refresh(refresh_id):
    refreshes = tolerant(
        "describe_instance_refreshes",
        lambda: autoscaling.describe_instance_refreshes(
            AutoScalingGroupName=ASG_NAME, InstanceRefreshIds=[refresh_id]
        )["InstanceRefreshes"],
        None,
    )
    if refreshes == []:
        print(json.dumps({"instance_refresh_not_found": refresh_id}))
    return refreshes[0] if refreshes else {}


def write_change(event, **fields):
    """Append one change line. The log timestamp is the event's own time, so a
    redelivered event writes the identical line; readers keep one record per id.
    A failed write raises, so EventBridge retries the delivery.
    """
    event_time = parse_ts(event["time"])
    record = change_record(event_time, **fields)
    logs.put_log_events(
        logGroupName=EPISODES_LOG_GROUP,
        logStreamName=CHANGES_LOG_STREAM,
        logEvents=[
            {
                "timestamp": int(event_time.timestamp() * 1000),
                "message": json.dumps(record),
            }
        ],
    )
    print(json.dumps({"change": record}))


def change_record(
    event_time, *, kind, id, outcome, creator, started, ended, description
):
    """The change-log line shape; `ended` falls back to the event's time."""
    ended = ended or event_time
    return {
        "at": iso(ended),
        "kind": kind,
        "id": id,
        "creator": creator,
        "outcome": outcome,
        "duration_s": int((ended - started).total_seconds()) if started else None,
        "description": description,
    }


# --- alarm transitions ----------------------------------------------------------


def handle_alarm(event):
    detail = event["detail"]
    value = detail["state"]["value"]
    if value == "ALARM":
        handle_down(detail)
    elif value == "OK":
        handle_recovered(detail)


def handle_down(detail):
    alarm_started = parse_ts(detail["state"]["timestamp"])
    now = datetime.datetime.now(datetime.UTC)
    started = first_down(edge_metric_series(alarm_started, now), alarm_started)
    state = load_state()
    interruption = latest_marker(
        attributable_interruptions(state, departed_interruptions(state))
    )

    cause = classify_cause(started, now, interruption)

    state["outage"] = {"started": iso(started), "cause": cause}
    save_state(state)

    lines = [f"{SITE_URL} is DOWN (since {iso(started)})."]
    if cause == "spot-reclaim":
        i = interruption
        lines.append(
            f"Cause: Spot reclaim of {i['id']} ({i['type']}, {i['az']}, {i['arch']}) at {i['time']}."
        )
        lines.append(
            "The ASG is requesting replacement Spot capacity; recovery time depends on availability."
        )
        subject = f"[{NAME_PREFIX}] DOWN - spot reclaim of {i['type']}"
    elif cause == "unknown":
        lines.append(
            "Cause: unknown so far; no marker or ASG/CodeDeploy record explains it yet. "
            "The RECOVERED email carries the cause once the replacement is serving."
        )
        subject = f"[{NAME_PREFIX}] DOWN - cause unknown"
    else:
        lines.append(f"Cause: {cause}.")
        subject = f"[{NAME_PREFIX}] DOWN - {cause}"
    lines.extend(reason_lines(cause, started, now))
    lines.append("A RECOVERED email with the outage duration will follow.")

    notify(subject, "\n".join(lines))


def handle_recovered(detail):
    if detail.get("previousState", {}).get("value") != "ALARM":
        return  # e.g. INSUFFICIENT_DATA -> OK on first deploy; not an outage

    state = load_state()
    if "outage" not in state:
        notify_wake()
        return

    started, ended = outage_edges(detail)
    duration_s = int((ended - started).total_seconds())
    state.pop("outage")
    cause, old = attribute_outage(state, started, ended)

    new = current_asg_instance()
    needed_at = parse_ts(old["time"]) if old and old.get("time") else started
    facts = launch_facts(new, needed_at, ended)
    activity = last_scaling_activity()

    notify(
        f"[{NAME_PREFIX}] RECOVERED after {fmt_duration(duration_s)} - {cause}",
        recovery_body(started, ended, duration_s, cause, old, new, facts, activity),
    )

    episode = episode_record(started, ended, duration_s, cause, old, new, facts)
    write_episode(episode, ended)
    save_state(state)
    print(json.dumps({"episode": episode}))


def outage_edges(detail):
    """The (started, ended) datetimes of the outage the alarm's edges bound,
    narrowed by the availability metric."""
    alarm_ended = parse_ts(detail["state"]["timestamp"])
    alarm_started = parse_ts(detail["previousState"]["timestamp"])
    series = edge_metric_series(alarm_started, alarm_ended)
    return first_down(series, alarm_started), recovery(series, alarm_ended)


def attribute_outage(state, started, ended):
    """The (cause, reclaimed instance or None) of the outage; removes the
    departed instances' warnings from `state` once they are attributed."""
    departed = departed_interruptions(state)
    interruption = latest_marker(attributable_interruptions(state, departed))
    cause = classify_cause(started, ended, interruption)
    # Consume the departed instances' warnings once attributed, so a later
    # unrelated outage can't be mis-tagged spot-reclaim off the same stale
    # warnings. A surviving instance's warning stays, and a failed ASG lookup
    # (departed is None) deletes nothing.
    old = interruption if cause == "spot-reclaim" else None
    if old:
        for id_ in departed or {}:
            state["interruptions"].pop(id_)
    return cause, old


def recovery_body(started, ended, duration_s, cause, old, new, facts, activity):
    lines = [
        f"{SITE_URL} RECOVERED after {fmt_duration(duration_s)} (down {iso(started)} - {iso(ended)})."
    ]
    lines.append(f"Cause: {cause}.")
    lines.extend(reason_lines(cause, started, ended))
    if old:
        lines.append(
            f"Reclaimed: {old['id']} ({old['type']}, {old['az']}, {old['arch']})."
        )
    if new:
        lines.append(
            f"Now serving: {new['id']} ({new['type']}, {new['az']}, {new['arch']}), launched {new['launched']}."
        )
        if cause == "spot-reclaim":
            lines.append(
                f"Warning to launch ~{fmt_duration(facts['capacity_wait_s'])}; "
                f"launch to serving ~{fmt_duration(facts['boot_to_serve_s'])}."
            )
    if activity:
        lines.append(f"Last ASG activity: {activity}")
    return "\n".join(lines)


def episode_record(started, ended, duration_s, cause, old, new, facts):
    return {
        "started": iso(started),
        "ended": iso(ended),
        "duration_s": duration_s,
        "cause": cause,
        "planned": cause in PLANNED_CAUSES,
        "old_instance": old,
        "new_instance": new,
        **facts,
    }


def write_episode(episode, ended):
    logs.put_log_events(
        logGroupName=EPISODES_LOG_GROUP,
        logStreamName=EPISODES_LOG_STREAM,
        logEvents=[
            {"timestamp": int(ended.timestamp() * 1000), "message": json.dumps(episode)}
        ],
    )


def notify_wake():
    """The alarm cleared with no open outage: the DOWN handler never ran for
    this alarm, either because the alarm rule is disabled while the
    environment sleeps or because the alarm rose before this function was
    wired to it. The alarm's own edges are not an outage, so no episode is
    recorded.
    """
    notify(
        f"[{NAME_PREFIX}] RECOVERED - no outage recorded",
        f"{SITE_URL} is serving again. The alarm cleared with no recorded outage: "
        "the environment was asleep, or the alarm rose before outages were being recorded.",
    )


# --- cause attribution -----------------------------------------------------------


def classify_cause(started, ended, interruption):
    """Ordered attribution checks for an outage spanning started..ended; first
    match wins, falling through to "unknown". See the module docstring for
    the ordering and the matching windows.
    """
    return (
        marker_cause(started, interruption) or pulled_cause(started, ended) or "unknown"
    )


def marker_cause(started, interruption):
    """The cause named by the first matching marker, else None. Markers are
    read from SSM only when the earlier ones did not match."""
    if attributed_by_marker(interruption, started, *MARKER_LEAD_BEFORE_OUTAGE_S):
        return "spot-reclaim"
    if attributed_by_marker(
        load_marker(LAST_RIGHTSIZE_PARAM), started, *MARKER_LEAD_AFTER_APP_STOPPED_S
    ):
        return "rightsize"
    if attributed_by_marker(
        load_marker(LAST_HEALTH_WATCHDOG_PARAM),
        started,
        *MARKER_LEAD_AFTER_APP_STOPPED_S,
    ):
        return "health-watchdog"
    if attributed_by_marker(
        load_marker(LAST_BACKUP_SNAPSHOT_PARAM), started, *MARKER_LEAD_BEFORE_OUTAGE_S
    ):
        return "backup"
    return None


def pulled_cause(started, ended):
    """The cause named by the first matching AWS activity near the outage,
    else None."""
    since = started - datetime.timedelta(seconds=PULLED_ATTRIBUTION_WINDOW_S)
    if recent_deployment(since, ended):
        return "deploy"
    if recent_instance_refresh(since, ended):
        return "instance-refresh"
    if recent_scaling_cause(since, ended, DESIRED_CAPACITY_CAUSE):
        return "capacity-change"
    if recent_scaling_cause(since, ended, UNHEALTHY_CAUSE):
        return "health-replace"
    return None


def attributed_by_marker(marker, started, min_lead_s, max_lead_s):
    """True if `marker` (a {"time": ..., ...} dict, or None/{} if nothing has
    ever been written) was written between min_lead_s and max_lead_s before
    `started`; a negative lead is a marker written after `started`. The
    marker's other keys (id/type/az/arch for a Spot interruption,
    instance_id for the watchdogs) are the caller's business.
    """
    if not marker or "time" not in marker:
        return False
    lead_s = (started - parse_ts(marker["time"])).total_seconds()
    return min_lead_s <= lead_s <= max_lead_s


def load_marker(param_name):
    """SSM parameter written by a script just before or while it acts (see
    the module docstring): {"time": ..., "instance_id": ...}. Returns {} --
    same as attributed_by_marker's "nothing written yet" case -- both when the
    parameter holds its pre-write "{}" default and when it predates this
    stack's Terraform apply entirely; a missing or unreadable marker must
    not crash cause attribution. An empty name (marker not configured) is {}
    without an SSM call.
    """
    if not param_name:
        return {}

    def read():
        try:
            marker = json.loads(
                ssm.get_parameter(Name=param_name)["Parameter"]["Value"]
            )
        except ssm.exceptions.ParameterNotFound:
            return {}
        if isinstance(marker, dict) and "time" in marker:
            parse_ts(marker["time"])
        elif marker:
            raise ValueError(f"marker is not a dict with a time: {marker!r}")
        return marker

    return tolerant(f"load_marker {param_name}", read, {})


def tolerant(name, lookup, default):
    """Run one AWS lookup. Any API failure (throttle, transient IAM issue)
    degrades to `default` rather than raising: a broken enrichment must never
    take down the email or change-log pipeline it feeds into.
    """
    try:
        return lookup()
    except Exception as e:
        print(json.dumps({f"{name}_failed": f"{type(e).__name__}: {e}"}))
        return default


def history_matches(name, check):
    """Run one AWS-history check; a failed lookup reads as "not matched"."""
    return tolerant(name, check, False)


def recent_deployment(since, until):
    """True if a person (or a rollback) created a CodeDeploy deployment for
    this app/group between `since` and `until`. Mirrors
    modules/status/lambda/status.py's deployment() query.
    """

    if not CODEDEPLOY_APP_NAME:
        return False

    def check():
        ids = codedeploy.list_deployments(
            applicationName=CODEDEPLOY_APP_NAME,
            deploymentGroupName=CODEDEPLOY_DEPLOYMENT_GROUP,
            createTimeRange={"start": since, "end": until},
        ).get("deployments", [])
        if not ids:
            return False
        details = codedeploy.batch_get_deployments(deploymentIds=ids[:25])[
            "deploymentsInfo"
        ]
        return any(d.get("creator") in DELIBERATE_DEPLOYMENT_CREATORS for d in details)

    return history_matches("recent_deployment", check)


def refreshes_between(since, until):
    """The ASG's instance refreshes whose StartTime falls between `since` and
    `until`. Raises on an API failure."""
    r = autoscaling.describe_instance_refreshes(AutoScalingGroupName=ASG_NAME)
    return [
        refresh
        for refresh in r.get("InstanceRefreshes", [])
        if refresh.get("StartTime") and since <= refresh["StartTime"] <= until
    ]


def recent_instance_refresh(since, until):
    """True if the ASG has an instance refresh started between `since` and
    `until`."""
    return history_matches(
        "recent_instance_refresh", lambda: bool(refreshes_between(since, until))
    )


def reason_lines(cause, started, ended):
    """The email's Reason line when an instance refresh caused the outage and
    the ami_refresh marker names one of the refreshes in the attribution
    window, else []. A refresh nothing wrote a marker for (one Terraform
    started) has no reason."""
    if cause != "instance-refresh":
        return []

    def read():
        marker = load_marker(REFRESH_REASON_PARAM)
        if not marker.get("reason"):
            return []
        since = started - datetime.timedelta(seconds=PULLED_ATTRIBUTION_WINDOW_S)
        ids = {r.get("InstanceRefreshId") for r in refreshes_between(since, ended)}
        return (
            [f"Reason: {marker['reason']}"] if marker.get("refresh_id") in ids else []
        )

    return tolerant("reason_lines", read, [])


def recent_scaling_cause(since, until, cause_fragment):
    """True if an ASG scaling activity started between `since` and `until`
    with `cause_fragment` in its Cause (case-insensitive).
    """

    def check():
        r = autoscaling.describe_scaling_activities(
            AutoScalingGroupName=ASG_NAME, MaxRecords=SCALING_ACTIVITY_PAGE
        )
        return any(
            a.get("StartTime")
            and since <= a["StartTime"] <= until
            and cause_fragment in (a.get("Cause") or "").lower()
            for a in r.get("Activities", [])
        )

    return history_matches("recent_scaling_cause", check)


# --- edge refinement ------------------------------------------------------------
# The alarm event's timestamps lag the real edges by the evaluation window. The
# per-minute SiteUp metric the alarm is actually watching carries the true
# edges at probe resolution, so the emails and the episode log read from it instead, falling
# back to the alarm timestamp whenever a datapoint is missing.


def edge_metric_series(start, end):
    """Sorted (timestamp, value) datapoints, over a padded window, for
    the SiteUp metric site_down alarms on, a single aggregated 0/1 series at
    1-minute granularity.

    Returns [] on any query failure; callers then fall back to alarm timestamps.
    """
    try:
        r = cloudwatch.get_metric_data(
            MetricDataQueries=[
                {
                    "Id": "edge",
                    "MetricStat": {
                        "Metric": {
                            "Namespace": METRIC_NAMESPACE,
                            "MetricName": "SiteUp",
                        },
                        "Period": 60,
                        "Stat": "Minimum",
                    },
                    "ReturnData": True,
                }
            ],
            StartTime=start - datetime.timedelta(seconds=EDGE_PAD_S),
            EndTime=end + datetime.timedelta(seconds=EDGE_PAD_S),
            ScanBy="TimestampAscending",
        )
    except (
        Exception
    ) as e:  # IAM, throttle: degrade to alarm edges, do not drop the email
        print(json.dumps({"edge_metric_series_failed": f"{type(e).__name__}: {e}"}))
        return []
    result = r["MetricDataResults"][0]
    return sorted(zip(result["Timestamps"], result["Values"]))


def down_times(series):
    """Timestamps of failing minutes: datapoints below 1, and every minute
    missing between two datapoints. A heartbeat publisher that is down
    publishes nothing.
    """
    downs = [ts for ts, value in series if value < 1]
    step = datetime.timedelta(seconds=60)
    for (earlier, _), (later, _) in itertools.pairwise(series):
        missing = earlier + step
        while missing < later:
            downs.append(missing)
            missing += step
    return downs


def first_down(series, fallback):
    """Timestamp of the first failing minute; outage start."""
    downs = down_times(series)
    return min(downs) if downs else fallback


def recovery(series, fallback):
    """Timestamp of the first passing datapoint after the last failing minute.

    Anchoring to the last failure (not the first pass) keeps a mid-outage flap
    from cutting the outage short.
    """
    downs = down_times(series)
    if not downs:
        return fallback
    ups = [ts for ts, value in series if value >= 1 and ts > max(downs)]
    return min(ups) if ups else fallback


# --- AWS lookups ----------------------------------------------------------------


def describe_instance(instance_id):
    r = ec2.describe_instances(InstanceIds=[instance_id])
    return instance_facts(instance_id, r["Reservations"][0]["Instances"][0])


def instance_facts(instance_id, i):
    return {
        "id": instance_id,
        "type": i["InstanceType"],
        "az": i["Placement"]["AvailabilityZone"],
        "arch": i["Architecture"],
        "launched": iso(i["LaunchTime"]),
        "lifecycle": "spot" if i.get("InstanceLifecycle") == "spot" else "on-demand",
    }


def launch_facts(new, needed_at, ended):
    """How the replacement came up: the wait for capacity (the moment it was
    needed to launch), the boot-to-serve time (launch to recovery), and what it
    ran on. All None when no instance is in service.
    """
    if not new:
        return {
            "capacity_wait_s": None,
            "boot_to_serve_s": None,
            "lifecycle": None,
            "spot_price": None,
        }
    launched = parse_ts(new["launched"])
    return {
        "capacity_wait_s": max(0, int((launched - needed_at).total_seconds())),
        "boot_to_serve_s": max(0, int((ended - launched).total_seconds())),
        "lifecycle": new["lifecycle"],
        "spot_price": spot_price_at(new) if new["lifecycle"] == "spot" else None,
    }


def spot_price_at(instance):
    """USD/h Spot price in effect for the instance's type and AZ at launch, or
    None if the lookup fails. Equal StartTime and EndTime return the price in
    effect at that moment.
    """
    launched = parse_ts(instance["launched"])
    try:
        r = ec2.describe_spot_price_history(
            InstanceTypes=[instance["type"]],
            AvailabilityZone=instance["az"],
            ProductDescriptions=["Linux/UNIX"],
            StartTime=launched,
            EndTime=launched,
            MaxResults=1,
        )
        return float(r["SpotPriceHistory"][0]["SpotPrice"])
    except Exception as e:
        print(json.dumps({"spot_price_failed": f"{type(e).__name__}: {e}"}))
        return None


def asg_instances():
    r = autoscaling.describe_auto_scaling_groups(AutoScalingGroupNames=[ASG_NAME])
    return r["AutoScalingGroups"][0]["Instances"]


def current_asg_instance():
    """The ASG's newest launch, which is the replacement when the old instance
    is still listed, or None; a raced terminating instance or a failed lookup
    leaves the email useful without it. An instance the batched describe does
    not return is skipped.
    """

    def lookup():
        ids = [i["InstanceId"] for i in asg_instances()]
        if not ids:
            return None
        r = ec2.describe_instances(InstanceIds=ids)
        found = [
            instance_facts(i["InstanceId"], i)
            for reservation in r["Reservations"]
            for i in reservation["Instances"]
        ]
        return max(found, key=lambda i: parse_ts(i["launched"])) if found else None

    return tolerant("current_asg_instance", lookup, None)


def departed_interruptions(state):
    """The state's Spot warnings whose instance has left the ASG's service, by
    instance id, or None when the ASG lookup fails. An instance still InService
    has departed only while its warning is inside the warning window: it is
    about to be terminated, and the alarm can fire before it is.
    """
    interruptions = state.get("interruptions", {})
    now = datetime.datetime.now(datetime.UTC)
    window = datetime.timedelta(seconds=INTERRUPTION_WARNING_WINDOW_S)

    def lookup():
        in_service = {
            i["InstanceId"]
            for i in asg_instances()
            if i["LifecycleState"] == "InService"
        }
        return {
            id_: m
            for id_, m in interruptions.items()
            if id_ not in in_service or now - parse_ts(m["time"]) < window
        }

    return tolerant("departed_interruptions", lookup, None)


def attributable_interruptions(state, departed):
    """The warnings eligible for attribution: the departed ones, or every
    warning when the ASG lookup failed (departed is None).
    """
    return state.get("interruptions", {}) if departed is None else departed


def latest_marker(markers):
    """The most recent of a {instance id: marker} dict, or None when empty."""
    return max(markers.values(), key=lambda m: parse_ts(m["time"]), default=None)


def last_scaling_activity():
    def lookup():
        r = autoscaling.describe_scaling_activities(
            AutoScalingGroupName=ASG_NAME, MaxRecords=1
        )
        if not r["Activities"]:
            return None
        a = r["Activities"][0]
        return f"{a['Description']} ({iso(a['StartTime'])})"

    return tolerant("last_scaling_activity", lookup, None)


# --- state + helpers -------------------------------------------------------------


def load_state():
    try:
        return json.loads(ssm.get_parameter(Name=STATE_PARAM)["Parameter"]["Value"])
    except ssm.exceptions.ParameterNotFound:  # first-apply race only
        return {}


def save_state(state):
    state.pop("last_interruption", None)
    ssm.put_parameter(
        Name=STATE_PARAM, Value=json.dumps(state), Type="String", Overwrite=True
    )


def notify(subject, body):
    sns.publish(TopicArn=SNS_TOPIC_ARN, Subject=subject[:100], Message=body)


def parse_ts(ts):
    """Both event formats: '2026-06-11T20:09:11Z' and '2026-06-11T20:09:11.123+0000'."""
    ts = ts.replace("Z", "+00:00")
    if "+" in ts and ":" not in ts.split("+")[1]:
        ts = ts[:-2] + ":" + ts[-2:]
    return datetime.datetime.fromisoformat(ts)


def iso(dt):
    return dt.astimezone(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def fmt_duration(seconds):
    seconds = max(0, int(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}h {m}m"
    if m:
        return f"{m}m {s}s"
    return f"{s}s"
