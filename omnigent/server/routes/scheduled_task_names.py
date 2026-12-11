"""One owner, one name: the duplicate check behind the scheduled-task create and rename routes.

Two rows with one name look identical in the Automations list (2026-12-11), so a create or a
rename that would repeat a name the same owner already has answers 409 and names the clash.
Names compare trimmed and case-insensitively. Rows that already share a name are left alone:
the check runs only when a name is being set.
"""

from __future__ import annotations

from collections.abc import Iterable

from omnigent.errors import ErrorCode, OmnigentError


def name_key(name: str) -> str:
    """The form two names compare in: trimmed, case-folded."""
    return name.strip().casefold()


def refuse_duplicate_name(
    name: str,
    owned_tasks: Iterable[object],
    *,
    exclude_id: str | None = None,
) -> None:
    """Raise a 409 when one of *owned_tasks* (the caller's own rows) already has *name*.

    :param exclude_id: A task's own id on a rename, so it never clashes with itself.
    :raises OmnigentError: ``CONFLICT``, naming the clashing task's id.
    """
    key = name_key(name)
    for task in owned_tasks:
        task_id = getattr(task, "id", None)
        if task_id == exclude_id:
            continue
        if name_key(str(getattr(task, "name", ""))) == key:
            raise OmnigentError(
                f"A scheduled task named '{name.strip()}' already exists "
                f"(id {task_id}); pick a different name.",
                code=ErrorCode.CONFLICT,
            )
