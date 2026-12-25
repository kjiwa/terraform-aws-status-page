"""Pure-function tests for the availability monitor's cause attribution and
edge-detection logic (classify_cause, attributed_by_marker, first_down,
recovery). No AWS dependency: boto3/botocore are stubbed out below before
availability.py is imported, so this never needs credentials, a region, or
network access -- only availability.py's module-level `boto3.client(...)`
calls need to not blow up at import time. The pulled-lookup collaborators
(recent_deployment, recent_instance_refresh, recent_scaling_cause), which
do make AWS calls, are monkeypatched rather than exercised, keeping
classify_cause's ordering the thing under test. End-to-end sequences live in
test_availability_replay.py.

Runnable two ways:
    pytest test_availability.py
    python3 test_availability.py
"""

import contextlib
import datetime
import importlib
import io
import json
import os
import sys
import types
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

# --- stub boto3/botocore so importing availability.py makes zero AWS calls
# and needs no region/credentials -- mirrors modules/status/lambda/test_status.py. ---

if "boto3" not in sys.modules:
    _fake_boto3 = types.ModuleType("boto3")

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

    _fake_boto3.client = lambda *args, **kwargs: _FakeClient()
    sys.modules["boto3"] = _fake_boto3

if "botocore" not in sys.modules:
    _fake_botocore = types.ModuleType("botocore")
    _fake_botocore_config = types.ModuleType("botocore.config")

    class _FakeConfig:
        def __init__(self, *args, **kwargs):
            pass

    _fake_botocore_config.Config = _FakeConfig
    _fake_botocore.config = _fake_botocore_config
    sys.modules["botocore"] = _fake_botocore
    sys.modules["botocore.config"] = _fake_botocore_config

# availability.py reads these via os.environ[...] (no default) at module level.
for _var, _val in [
    ("SITE_URL", "https://example.invalid"),
    ("CANARY_ENABLED", "true"),
    ("PLANNED_CAUSES", "rightsize,deploy,instance-refresh,capacity-change,backup"),
    ("NAME_PREFIX", "test-site"),
    ("ASG_NAME", "test-asg"),
    ("SNS_TOPIC_ARN", "arn:aws:sns:us-east-1:123456789012:test-topic"),
    ("STATE_PARAM", "/test/state"),
    ("EPISODES_LOG_GROUP", "test-log-group"),
    ("EPISODES_LOG_STREAM", "test-log-stream"),
    ("CHANGES_LOG_STREAM", "test-changes-stream"),
    ("SPOT_INTERRUPTIONS_LOG_GROUP", "test-spot-group"),
    ("SPOT_WARNINGS_LOG_STREAM", "warnings"),
    ("METRIC_NAMESPACE", "test/SiteUp"),
    ("CODEDEPLOY_APP_NAME", "test-app"),
    ("CODEDEPLOY_DEPLOYMENT_GROUP", "test-group"),
    ("LAST_RIGHTSIZE_PARAM", "/test/last-rightsize"),
    ("LAST_HEALTH_WATCHDOG_PARAM", "/test/last-health-watchdog"),
    ("LAST_BACKUP_SNAPSHOT_PARAM", "/test/last-backup-snapshot"),
    ("REFRESH_REASON_PARAM", "/test/refresh-reason"),
    ("DELIBERATE_DEPLOYMENT_CREATORS", "user,codeDeployRollback"),
]:
    os.environ.setdefault(_var, _val)

import availability

UTC = datetime.UTC


def dt(*args):
    return datetime.datetime(*args, tzinfo=UTC)


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


BEFORE = availability.MARKER_LEAD_BEFORE_OUTAGE_S
AFTER = availability.MARKER_LEAD_AFTER_APP_STOPPED_S


class AttributedByMarkerTests(unittest.TestCase):
    """Window-math edge cases for attributed_by_marker(marker, started,
    min_lead_s, max_lead_s), where lead = started - marker time."""

    started = dt(2026, 7, 15, 12, 15, 0)

    def marker_lead(self, lead_s):
        return {"time": iso(self.started - datetime.timedelta(seconds=lead_s))}

    def test_none_marker_is_false(self):
        self.assertFalse(availability.attributed_by_marker(None, self.started, *BEFORE))

    def test_empty_marker_is_false(self):
        self.assertFalse(availability.attributed_by_marker({}, self.started, *BEFORE))

    def test_marker_missing_time_key_is_false(self):
        self.assertFalse(
            availability.attributed_by_marker({"id": "i-123"}, self.started, *BEFORE)
        )

    def test_before_outage_window_edges(self):
        lo, hi = BEFORE
        for lead_s, expected in [
            (hi, True),
            (hi + 1, False),
            (0, True),
            (lo, True),
            (lo - 1, False),
        ]:
            with self.subTest(lead_s=lead_s):
                self.assertEqual(
                    availability.attributed_by_marker(
                        self.marker_lead(lead_s), self.started, *BEFORE
                    ),
                    expected,
                )

    def test_after_app_stopped_window_edges(self):
        lo, hi = AFTER
        for lead_s, expected in [
            (lo, True),
            (lo - 1, False),
            (0, True),
            (hi, True),
            (hi + 1, False),
        ]:
            with self.subTest(lead_s=lead_s):
                self.assertEqual(
                    availability.attributed_by_marker(
                        self.marker_lead(lead_s), self.started, *AFTER
                    ),
                    expected,
                )


class ClassifyCauseOrderingTests(unittest.TestCase):
    """classify_cause() tries checks in a fixed order and takes the first
    match. Each test arranges synthetic signals so more than one check WOULD
    match, to prove the earlier one in the order wins.
    """

    def setUp(self):
        self.started = dt(2026, 7, 15, 12, 30, 0)
        self.ended = dt(2026, 7, 15, 12, 40, 0)
        self.matching = set()
        self._patches = [
            mock.patch.object(
                availability,
                "recent_deployment",
                side_effect=lambda *_: "deploy" in self.matching,
            ),
            mock.patch.object(
                availability,
                "recent_instance_refresh",
                side_effect=lambda *_: "instance-refresh" in self.matching,
            ),
            mock.patch.object(
                availability,
                "recent_scaling_cause",
                side_effect=lambda _s, _e, fragment: fragment in self.matching,
            ),
        ]
        for p in self._patches:
            p.start()
            self.addCleanup(p.stop)

    def marker_at(self, seconds_before):
        return {"time": iso(self.started - datetime.timedelta(seconds=seconds_before))}

    def classify(self, interruption=None, markers=None):
        markers = markers or {}
        with mock.patch.object(
            availability, "load_marker", side_effect=lambda name: markers.get(name, {})
        ):
            return availability.classify_cause(self.started, self.ended, interruption)

    def test_spot_reclaim_beats_everything(self):
        self.matching = {
            "deploy",
            "instance-refresh",
            availability.DESIRED_CAPACITY_CAUSE,
            availability.UNHEALTHY_CAUSE,
        }
        markers = {
            availability.LAST_RIGHTSIZE_PARAM: self.marker_at(60),
            availability.LAST_HEALTH_WATCHDOG_PARAM: self.marker_at(60),
            availability.LAST_BACKUP_SNAPSHOT_PARAM: self.marker_at(60),
        }
        self.assertEqual(self.classify(self.marker_at(60), markers), "spot-reclaim")

    def test_rightsize_beats_health_watchdog_backup_and_pulled_checks(self):
        self.matching = {"deploy", "instance-refresh"}
        markers = {
            availability.LAST_RIGHTSIZE_PARAM: self.marker_at(-60),
            availability.LAST_HEALTH_WATCHDOG_PARAM: self.marker_at(-60),
            availability.LAST_BACKUP_SNAPSHOT_PARAM: self.marker_at(60),
        }
        self.assertEqual(self.classify(markers=markers), "rightsize")

    def test_health_watchdog_beats_backup(self):
        markers = {
            availability.LAST_HEALTH_WATCHDOG_PARAM: self.marker_at(-60),
            availability.LAST_BACKUP_SNAPSHOT_PARAM: self.marker_at(60),
        }
        self.assertEqual(self.classify(markers=markers), "health-watchdog")

    def test_backup_beats_pulled_checks(self):
        self.matching = {"deploy"}
        markers = {availability.LAST_BACKUP_SNAPSHOT_PARAM: self.marker_at(60)}
        self.assertEqual(self.classify(markers=markers), "backup")

    def test_deploy_beats_refresh_and_scaling(self):
        self.matching = {"deploy", "instance-refresh", availability.UNHEALTHY_CAUSE}
        self.assertEqual(self.classify(), "deploy")

    def test_instance_refresh_beats_scaling(self):
        self.matching = {"instance-refresh", availability.DESIRED_CAPACITY_CAUSE}
        self.assertEqual(self.classify(), "instance-refresh")

    def test_capacity_change_beats_health_replace(self):
        self.matching = {
            availability.DESIRED_CAPACITY_CAUSE,
            availability.UNHEALTHY_CAUSE,
        }
        self.assertEqual(self.classify(), "capacity-change")

    def test_health_replace_is_last_before_unknown(self):
        self.matching = {availability.UNHEALTHY_CAUSE}
        self.assertEqual(self.classify(), "health-replace")

    def test_unknown_when_nothing_matches(self):
        self.assertEqual(self.classify(), "unknown")

    def test_stale_spot_interruption_outside_window_falls_through(self):
        self.matching = {"deploy"}
        self.assertEqual(self.classify(self.marker_at(3600)), "deploy")

    def test_planned_causes(self):
        self.assertEqual(
            availability.PLANNED_CAUSES,
            {"rightsize", "deploy", "instance-refresh", "capacity-change", "backup"},
        )


class FirstDownRecoveryTests(unittest.TestCase):
    """Edge-detection over a synthetic SiteUp metric time series:
    [(timestamp, value), ...] where value < 1 means down.
    """

    def test_first_down_picks_earliest_failing_datapoint(self):
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 1),
            (dt(2026, 7, 15, 12, 1, 0), 0),
            (dt(2026, 7, 15, 12, 2, 0), 0),
            (dt(2026, 7, 15, 12, 3, 0), 1),
        ]
        fallback = dt(2026, 7, 15, 11, 0, 0)
        self.assertEqual(
            availability.first_down(series, fallback), dt(2026, 7, 15, 12, 1, 0)
        )

    def test_first_down_falls_back_when_never_down(self):
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 1),
            (dt(2026, 7, 15, 12, 1, 0), 1),
        ]
        fallback = dt(2026, 7, 15, 11, 0, 0)
        self.assertEqual(availability.first_down(series, fallback), fallback)

    def test_first_down_falls_back_on_empty_series(self):
        fallback = dt(2026, 7, 15, 11, 0, 0)
        self.assertEqual(availability.first_down([], fallback), fallback)

    def test_first_down_when_down_for_entire_window(self):
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 0),
            (dt(2026, 7, 15, 12, 1, 0), 0),
            (dt(2026, 7, 15, 12, 2, 0), 0),
        ]
        fallback = dt(2026, 7, 15, 11, 0, 0)
        self.assertEqual(
            availability.first_down(series, fallback), dt(2026, 7, 15, 12, 0, 0)
        )

    def test_recovery_anchors_to_last_down_not_first(self):
        # A mid-outage flap (down, up, down, up) must not cut the outage short:
        # recovery should return the pass AFTER the LAST failing datapoint.
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 0),
            (dt(2026, 7, 15, 12, 1, 0), 1),  # a flap back up
            (dt(2026, 7, 15, 12, 2, 0), 0),  # down again
            (dt(2026, 7, 15, 12, 3, 0), 1),  # the real recovery
        ]
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(
            availability.recovery(series, fallback), dt(2026, 7, 15, 12, 3, 0)
        )

    def test_recovery_falls_back_when_never_down(self):
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 1),
            (dt(2026, 7, 15, 12, 1, 0), 1),
        ]
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(availability.recovery(series, fallback), fallback)

    def test_recovery_falls_back_on_empty_series(self):
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(availability.recovery([], fallback), fallback)

    def test_recovery_falls_back_when_down_for_entire_window(self):
        # Down through the whole series with no subsequent "up" datapoint:
        # there is nothing to anchor a real recovery to, so it must fall back
        # rather than fabricating a recovery time.
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 0),
            (dt(2026, 7, 15, 12, 1, 0), 0),
            (dt(2026, 7, 15, 12, 2, 0), 0),
        ]
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(availability.recovery(series, fallback), fallback)

    def test_a_gap_in_the_series_is_down(self):
        # A heartbeat publisher that is down publishes nothing, so the outage
        # is the missing minutes, not a run of zeros.
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 1),
            (dt(2026, 7, 15, 12, 10, 0), 1),
        ]
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(
            availability.first_down(series, fallback), dt(2026, 7, 15, 12, 1, 0)
        )
        self.assertEqual(
            availability.recovery(series, fallback), dt(2026, 7, 15, 12, 10, 0)
        )

    def test_a_gap_followed_by_zeros_ends_at_the_first_pass(self):
        series = [
            (dt(2026, 7, 15, 12, 0, 0), 1),
            (dt(2026, 7, 15, 12, 10, 0), 0),
            (dt(2026, 7, 15, 12, 11, 0), 1),
        ]
        fallback = dt(2026, 7, 15, 13, 0, 0)
        self.assertEqual(
            availability.first_down(series, fallback), dt(2026, 7, 15, 12, 1, 0)
        )
        self.assertEqual(
            availability.recovery(series, fallback), dt(2026, 7, 15, 12, 11, 0)
        )


class BotoConfigTests(unittest.TestCase):
    """Every module-level client carries the bounded-timeout config."""

    def test_clients_share_bounded_config(self):
        try:
            with (
                mock.patch("botocore.config.Config") as config_cls,
                mock.patch("boto3.client") as client,
            ):
                importlib.reload(availability)
        finally:
            importlib.reload(availability)

        config_cls.assert_called_once_with(
            connect_timeout=3,
            read_timeout=8,
            retries={"max_attempts": 2, "mode": "standard"},
        )
        self.assertEqual(
            {c.args[0] for c in client.call_args_list},
            {
                "cloudwatch",
                "ec2",
                "autoscaling",
                "codedeploy",
                "ssm",
                "sns",
                "logs",
            },
        )
        for call in client.call_args_list:
            self.assertIs(call.kwargs["config"], config_cls.return_value)


class OptionalIntegrationTests(unittest.TestCase):
    """CodeDeploy and the marker parameters are optional: unset is "", and
    the lookups answer without calling AWS.
    """

    def test_recent_deployment_false_without_codedeploy(self):
        since = datetime.datetime(2026, 1, 1, tzinfo=UTC)
        with (
            mock.patch.object(availability, "CODEDEPLOY_APP_NAME", ""),
            mock.patch.object(availability, "codedeploy") as cd,
        ):
            self.assertFalse(availability.recent_deployment(since, since))
        self.assertEqual(cd.mock_calls, [])

    def test_load_marker_empty_param_is_empty_without_ssm_call(self):
        with mock.patch.object(availability, "ssm") as ssm:
            self.assertEqual(availability.load_marker(""), {})
        self.assertEqual(ssm.mock_calls, [])

    def test_empty_creators_parse_to_empty_set(self):
        try:
            with mock.patch.dict(os.environ, {"DELIBERATE_DEPLOYMENT_CREATORS": ""}):
                importlib.reload(availability)
            self.assertEqual(availability.DELIBERATE_DEPLOYMENT_CREATORS, set())
        finally:
            importlib.reload(availability)


class DownPathDegradationTests(unittest.TestCase):
    """A broken enrichment lookup must never cost the DOWN or RECOVERED email."""

    STATE_PARAM = "/test/state"

    class FakeSsm:
        class exceptions:
            class ParameterNotFound(Exception):
                pass

        def __init__(self, marker_value=None, marker_error=None):
            self.marker_value = marker_value
            self.marker_error = marker_error
            self.puts = []

        def get_parameter(self, Name):
            if Name == "/test/state":
                return {"Parameter": {"Value": self.state_value}}
            if self.marker_error:
                raise self.marker_error
            return {"Parameter": {"Value": self.marker_value}}

        def put_parameter(self, **kwargs):
            self.puts.append(kwargs)

        state_value = "{}"

    def run_down(self, ssm):
        sns = mock.Mock()
        detail = {"state": {"timestamp": "2026-09-15T10:00:00Z"}}
        with (
            mock.patch.object(availability, "ssm", ssm),
            mock.patch.object(availability, "sns", sns),
            mock.patch.object(availability, "edge_metric_series", return_value=[]),
            mock.patch.object(availability, "recent_deployment", return_value=False),
            mock.patch.object(
                availability, "recent_instance_refresh", return_value=False
            ),
            mock.patch.object(availability, "recent_scaling_cause", return_value=False),
        ):
            availability.handle_down(detail)
        return sns

    def test_marker_access_denied_still_sends_down_and_saves_state(self):
        class AccessDenied(Exception):
            pass

        ssm = self.FakeSsm(marker_error=AccessDenied("not authorized"))
        sns = self.run_down(ssm)
        sns.publish.assert_called_once()
        self.assertEqual(len(ssm.puts), 1)

    def test_marker_non_json_still_sends_down_and_saves_state(self):
        ssm = self.FakeSsm(marker_value="not json")
        sns = self.run_down(ssm)
        sns.publish.assert_called_once()
        self.assertEqual(len(ssm.puts), 1)

    def test_marker_valid_json_without_a_usable_time_still_sends_down(self):
        for value in ("5", '"abc"', "[1]", '{"time": "garbage"}', '{"time": 7}'):
            with self.subTest(value=value):
                ssm = self.FakeSsm(marker_value=value)
                sns = self.run_down(ssm)
                sns.publish.assert_called_once()
                self.assertEqual(len(ssm.puts), 1)

    def test_recovered_lookups_degrade_to_absent(self):
        autoscaling = mock.Mock()
        autoscaling.describe_auto_scaling_groups.side_effect = RuntimeError("throttled")
        autoscaling.describe_scaling_activities.side_effect = RuntimeError("throttled")
        with mock.patch.object(availability, "autoscaling", autoscaling):
            self.assertIsNone(availability.current_asg_instance())
            self.assertIsNone(availability.last_scaling_activity())

    def asg(self, *instances):
        autoscaling = mock.Mock()
        autoscaling.describe_auto_scaling_groups.return_value = {
            "AutoScalingGroups": [
                {
                    "Instances": [
                        {"InstanceId": i, "LifecycleState": s} for i, s in instances
                    ]
                }
            ]
        }
        return autoscaling

    def test_failed_asg_lookup_has_no_departed_set(self):
        autoscaling = mock.Mock()
        autoscaling.describe_auto_scaling_groups.side_effect = RuntimeError("throttled")
        state = {"interruptions": {"i-1": {"time": "2026-07-15T12:00:00Z"}}}
        with mock.patch.object(availability, "autoscaling", autoscaling):
            self.assertIsNone(availability.departed_interruptions(state))
        self.assertEqual(
            availability.attributable_interruptions(state, None),
            state["interruptions"],
        )

    def test_terminating_instance_counts_as_departed(self):
        autoscaling = self.asg(("i-1", "Terminating"), ("i-2", "InService"))
        interruptions = {
            "i-1": {"time": "2026-07-15T12:00:00Z"},
            "i-2": {"time": "2026-07-15T12:00:30Z"},
        }
        with mock.patch.object(availability, "autoscaling", autoscaling):
            departed = availability.departed_interruptions(
                {"interruptions": interruptions}
            )
        self.assertEqual(list(departed), ["i-1"])

    def test_in_service_instance_inside_the_warning_window_is_departed(self):
        now = datetime.datetime.now(UTC)
        age = availability.INTERRUPTION_WARNING_WINDOW_S
        interruptions = {
            "i-fresh": {"time": iso(now - datetime.timedelta(seconds=30))},
            "i-stale": {"time": iso(now - datetime.timedelta(seconds=age + 60))},
        }
        autoscaling = self.asg(("i-fresh", "InService"), ("i-stale", "InService"))
        with mock.patch.object(availability, "autoscaling", autoscaling):
            departed = availability.departed_interruptions(
                {"interruptions": interruptions}
            )
        self.assertEqual(list(departed), ["i-fresh"])

    def test_save_state_drops_the_legacy_last_interruption_key(self):
        ssm = self.FakeSsm()
        with mock.patch.object(availability, "ssm", ssm):
            availability.save_state({"last_interruption": {"id": "i-1"}, "a": 1})
        self.assertEqual(json.loads(ssm.puts[0]["Value"]), {"a": 1})

    def test_current_asg_instance_batches_one_describe_and_skips_missing(self):
        autoscaling = self.asg(("i-1", "InService"), ("i-2", "InService"))
        ec2 = mock.Mock()
        ec2.describe_instances.return_value = {
            "Reservations": [
                {
                    "Instances": [
                        {
                            "InstanceId": "i-2",
                            "InstanceType": "t4g.small",
                            "Placement": {"AvailabilityZone": "us-east-1a"},
                            "Architecture": "arm64",
                            "LaunchTime": dt(2026, 7, 15, 12),
                        }
                    ]
                }
            ]
        }
        with (
            mock.patch.object(availability, "autoscaling", autoscaling),
            mock.patch.object(availability, "ec2", ec2),
        ):
            found = availability.current_asg_instance()
        ec2.describe_instances.assert_called_once_with(InstanceIds=["i-1", "i-2"])
        self.assertEqual(found["id"], "i-2")

    def test_failed_asg_lookup_deletes_no_warning_on_recovery(self):
        warnings = {
            "i-1": {
                "time": "2026-09-15T09:59:00Z",
                "id": "i-1",
                "type": "t4g.small",
                "az": "us-east-1a",
                "arch": "arm64",
            },
            "i-2": {
                "time": "2026-09-15T09:58:00Z",
                "id": "i-2",
                "type": "t4g.small",
                "az": "us-east-1a",
                "arch": "arm64",
            },
        }
        ssm = self.FakeSsm()
        ssm.state_value = json.dumps(
            {
                "outage": {"started": "2026-09-15T10:00:00Z", "cause": "unknown"},
                "interruptions": warnings,
            }
        )
        autoscaling = mock.Mock()
        autoscaling.describe_auto_scaling_groups.side_effect = RuntimeError("throttled")
        autoscaling.describe_scaling_activities.side_effect = RuntimeError("throttled")
        with (
            mock.patch.object(availability, "ssm", ssm),
            mock.patch.object(availability, "sns", mock.Mock()),
            mock.patch.object(availability, "logs", mock.Mock()),
            mock.patch.object(availability, "autoscaling", autoscaling),
            mock.patch.object(availability, "edge_metric_series", return_value=[]),
        ):
            availability.handle_recovered(
                {
                    "state": {"value": "OK", "timestamp": "2026-09-15T10:10:00Z"},
                    "previousState": {
                        "value": "ALARM",
                        "timestamp": "2026-09-15T10:00:00Z",
                    },
                }
            )
        self.assertEqual(json.loads(ssm.puts[-1]["Value"])["interruptions"], warnings)


class UnrecordedRecoveryTests(unittest.TestCase):
    def test_recovery_without_an_open_outage_does_not_claim_a_sleep(self):
        detail = {
            "state": {"value": "OK", "timestamp": "2026-07-15T12:10:00.000+0000"},
            "previousState": {"value": "ALARM"},
        }
        with (
            mock.patch.object(availability, "load_state", return_value={}),
            mock.patch.object(availability, "notify") as notify,
        ):
            availability.handle_recovered(detail)
        subject, body = notify.call_args.args
        self.assertIn("no outage recorded", subject)
        self.assertNotIn("slept.", body)


class ScheduledEventTests(unittest.TestCase):
    def test_scheduled_event_probes_when_canary_enabled(self):
        with (
            mock.patch.object(availability, "CANARY_ENABLED", True),
            mock.patch.object(availability, "probe") as probe,
        ):
            availability.handler({"detail-type": "Scheduled Event"}, None)
        probe.assert_called_once_with()

    def test_scheduled_event_without_canary_backfills_instead_of_probing(self):
        with (
            mock.patch.object(availability, "CANARY_ENABLED", False),
            mock.patch.object(availability, "probe") as probe,
            mock.patch.object(availability, "backfill") as backfill,
        ):
            availability.handler({"detail-type": "Scheduled Event"}, None)
        probe.assert_not_called()
        backfill.assert_called_once_with()

    def test_other_events_do_not_backfill(self):
        with (
            mock.patch.object(availability, "CANARY_ENABLED", False),
            mock.patch.object(availability, "backfill") as backfill,
        ):
            availability.handler({"detail-type": "Something Else"}, None)
        backfill.assert_not_called()


class ProbeMetricTests(unittest.TestCase):
    """LATENCY_METRIC_ENABLED drops LatencyMs from what the probe publishes,
    not from what it logs.
    """

    def _probe(self, env):
        response = mock.MagicMock()
        response.__enter__.return_value.status = 200
        cloudwatch = mock.Mock()
        out = io.StringIO()
        try:
            with mock.patch.dict(os.environ, env):
                importlib.reload(availability)
            with (
                mock.patch.object(availability, "cloudwatch", cloudwatch),
                mock.patch("urllib.request.urlopen", return_value=response),
                contextlib.redirect_stdout(out),
            ):
                availability.probe()
        finally:
            importlib.reload(availability)
        metrics = cloudwatch.put_metric_data.call_args.kwargs["MetricData"]
        return [m["MetricName"] for m in metrics], json.loads(out.getvalue())

    def test_publishes_latency_when_unset_or_enabled(self):
        for env in [{}, {"LATENCY_METRIC_ENABLED": "true"}]:
            with self.subTest(env=env):
                names, _ = self._probe(env)
                self.assertEqual(names, ["SiteUp", "LatencyMs"])

    def test_disabled_publishes_site_up_only_and_still_logs_ms(self):
        names, record = self._probe({"LATENCY_METRIC_ENABLED": "false"})
        self.assertEqual(names, ["SiteUp"])
        self.assertIn("ms", record)


class BackfillTests(unittest.TestCase):
    """A heartbeat publisher that is down publishes nothing; the backfill
    writes the explicit 0 so the alarm and every reader see the minute.
    """

    NOW = dt(2026, 7, 15, 12, 10, 30)
    MINUTE = dt(2026, 7, 15, 12, 8, 0)

    def _run(self, datapoints):
        cloudwatch = mock.Mock()
        cloudwatch.get_metric_statistics.return_value = {"Datapoints": datapoints}
        with mock.patch.object(availability, "cloudwatch", cloudwatch):
            availability.backfill(self.NOW)
        cloudwatch.get_metric_data.assert_not_called()
        return cloudwatch

    def test_writes_zero_for_a_minute_with_no_datapoint(self):
        cloudwatch = self._run([])
        cloudwatch.get_metric_statistics.assert_called_once_with(
            Namespace=availability.METRIC_NAMESPACE,
            MetricName="SiteUp",
            StartTime=self.MINUTE,
            EndTime=self.MINUTE + datetime.timedelta(minutes=1),
            Period=60,
            Statistics=["SampleCount"],
        )
        cloudwatch.put_metric_data.assert_called_once_with(
            Namespace=availability.METRIC_NAMESPACE,
            MetricData=[
                {
                    "MetricName": "SiteUp",
                    "Value": 0,
                    "Unit": "None",
                    "Timestamp": self.MINUTE,
                }
            ],
        )

    def test_writes_nothing_for_a_minute_that_has_a_datapoint(self):
        cloudwatch = self._run([{"Timestamp": self.MINUTE, "SampleCount": 1.0}])
        cloudwatch.put_metric_data.assert_not_called()


class InterruptionLoggingTests(unittest.TestCase):
    def test_handle_interruption_logs_marker_to_warnings_stream(self):
        info = {
            "id": "i-0788a1c9b3033dfc8",
            "type": "t3.nano",
            "az": "us-west-2d",
            "arch": "x86_64",
            "launched": "2026-12-03T08:00:00Z",
            "lifecycle": "spot",
        }
        logs = mock.Mock()
        with (
            mock.patch.object(availability, "describe_instance", return_value=info),
            mock.patch.object(availability, "load_state", return_value={}),
            mock.patch.object(availability, "save_state") as save_state,
            mock.patch.object(availability, "logs", logs),
        ):
            availability.handle_interruption(
                {
                    "time": "2026-12-03T09:25:13Z",
                    "detail": {"instance-id": "i-0788a1c9b3033dfc8"},
                }
            )
        save_state.assert_called_once()
        logs.put_log_events.assert_called_once()
        kwargs = logs.put_log_events.call_args.kwargs
        self.assertEqual(
            kwargs["logGroupName"], availability.SPOT_INTERRUPTIONS_LOG_GROUP
        )
        self.assertEqual(kwargs["logStreamName"], availability.SPOT_WARNINGS_LOG_STREAM)
        record = json.loads(kwargs["logEvents"][0]["message"])
        self.assertEqual(record["id"], "i-0788a1c9b3033dfc8")
        self.assertEqual(record["az"], "us-west-2d")
        self.assertEqual(record["type"], "t3.nano")
        self.assertEqual(record["time"], "2026-12-03T09:25:13Z")


if __name__ == "__main__":
    unittest.main()
