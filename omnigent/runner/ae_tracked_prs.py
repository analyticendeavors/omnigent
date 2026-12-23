"""The session's tracked pull requests from the registry file alone (``tracked_only``).

A server that only needs to know which pull requests a chat tracks used to load the whole
panel (:func:`omnigent.runner.pr_resource.pr_info`), which runs ``gh`` for the selected pull
request and for every stale title. This read runs no ``gh`` and no ``git``, discovers nothing
and records nothing: the entries, their ``relationship`` and any stored ``title`` are as the
registry has them. A corrupt or busy registry raises :class:`ValueError`, as in the full read,
so an unreadable list never looks like an empty one.
"""

from __future__ import annotations

from typing import Any

from omnigent.runner.session_prs import SessionPrRegistry


def tracked_prs(_root: str, *, session_id: str) -> dict[str, Any]:
    """The tracked list of *session_id*; ``tracked_only`` tells it from a full answer.

    :param _root: Workspace path, unused: the caller has checked that it exists.
    :raises ValueError: If the registry is corrupt or busy.
    """
    return {
        "object": "session.github.info",
        "tracked_only": True,
        "tracking_available": True,
        "prs": [entry.model_dump() for entry in SessionPrRegistry(session_id).list()],
    }
