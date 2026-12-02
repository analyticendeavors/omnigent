"""Keep a child Claude session off the account's claude.ai connectors.

Every Claude session that signs in with the account loads all of its claude.ai
connectors (HubSpot, Gmail, Trello, ae-rules, task-store and the rest). A child
session made by another session in a family does not need them, and each one adds
about 146 tools to its prompt and a handshake to every connector Worker. On
2026-11-30 many short child sessions made that handshake traffic about seven
times normal on three Cloudflare Workers.

A family child (decided by :func:`omnigent.inner.ae_roles.is_family_child`, the
rule the family view and the compact window use) gets
``ENABLE_CLAUDEAI_MCP_SERVERS=false``. Local MCP servers (``ae``, ``m365`` and
the like) still load. A lead or standalone session never gets it. A child that
needs the connectors carries the label ``ae.connectors`` set to ``on``.
"""

from __future__ import annotations

from collections.abc import Mapping, MutableMapping

from omnigent.inner.ae_roles import is_family_child

CONNECTORS_ENV = "ENABLE_CLAUDEAI_MCP_SERVERS"
OPT_IN_LABEL = "ae.connectors"
OPT_IN_VALUE = "on"


def child_skips_connectors(labels: object, parent_session_id: object = None) -> bool:
    """
    Whether a session launches with the claude.ai connectors switched off.

    :param labels: The session's labels, e.g. ``{"ae.orch": "conv_lead"}``; any
        non-dict reads as no labels.
    :param parent_session_id: The session's parent id, e.g. ``"conv_p"``, or None.
    :returns: True for a family child that did not opt in with ``ae.connectors=on``.
    """
    if not is_family_child(labels, parent_session_id):
        return False
    label_map = labels if isinstance(labels, dict) else {}
    return str(label_map.get(OPT_IN_LABEL, "")).strip().lower() != OPT_IN_VALUE


def apply_child_connectors_off(
    env: MutableMapping[str, str],
    *,
    skip_connectors: bool,
    inherited_env: Mapping[str, str],
) -> None:
    """
    Set the connectors switch in a launch env, in place.

    Does nothing when ``skip_connectors`` is False, and never replaces a value the
    launch env or the runner env it inherits already carries.

    :param env: The Claude pane's launch env overrides, changed in place.
    :param skip_connectors: From :func:`child_skips_connectors`.
    :param inherited_env: The runner environment the pane inherits.
    """
    if not skip_connectors:
        return
    if CONNECTORS_ENV in env or CONNECTORS_ENV in inherited_env:
        return
    env[CONNECTORS_ENV] = "false"
