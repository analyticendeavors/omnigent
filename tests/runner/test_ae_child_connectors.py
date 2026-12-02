"""A family child launches without the claude.ai connectors unless it opts in."""

from __future__ import annotations

import pytest

from omnigent.runner.ae_child_connectors import (
    CONNECTORS_ENV,
    apply_child_connectors_off,
    child_skips_connectors,
)


@pytest.mark.parametrize(
    "labels,parent,expected",
    [
        pytest.param({}, None, False, id="lead"),
        pytest.param({"ae.orch": "1"}, None, False, id="standalone-orch-one"),
        pytest.param({"ae.orch": "conv_lead"}, None, True, id="orch-label-child"),
        pytest.param({}, "conv_p", True, id="parent-session-id"),
        pytest.param({"ae.orch": "conv_lead", "ae.connectors": "on"}, None, False, id="opt-in"),
        pytest.param({}, "conv_p", True, id="child-no-label"),
        pytest.param({"ae.connectors": " ON "}, "conv_p", False, id="opt-in-case-space"),
        pytest.param({"ae.connectors": "off"}, "conv_p", True, id="opt-in-other-value"),
        pytest.param(None, "conv_p", True, id="non-dict-labels"),
    ],
)
def test_decision_follows_the_family_rule_and_the_opt_in(
    labels: object, parent: str | None, expected: bool
) -> None:
    assert child_skips_connectors(labels, parent) is expected


def test_child_gets_the_switch() -> None:
    env: dict[str, str] = {"A": "1"}
    apply_child_connectors_off(env, skip_connectors=True, inherited_env={})
    assert env == {"A": "1", CONNECTORS_ENV: "false"}


def test_lead_gets_nothing() -> None:
    env: dict[str, str] = {}
    apply_child_connectors_off(env, skip_connectors=False, inherited_env={})
    assert env == {}


def test_existing_value_is_kept() -> None:
    env = {CONNECTORS_ENV: "true"}
    apply_child_connectors_off(env, skip_connectors=True, inherited_env={})
    assert env == {CONNECTORS_ENV: "true"}
    env2: dict[str, str] = {}
    apply_child_connectors_off(env2, skip_connectors=True, inherited_env={CONNECTORS_ENV: "true"})
    assert env2 == {}
