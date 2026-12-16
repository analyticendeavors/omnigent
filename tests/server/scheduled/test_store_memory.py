"""In-memory task settings (stores without a database) end with their store.

They were once held in module dicts keyed by ``id(store)``. CPython reuses a
freed address, so a later fake store could read an earlier test's setting.
"""

from __future__ import annotations

import gc
from collections.abc import Callable
from typing import Any

import pytest

from omnigent.server.scheduled import retention, task_account, task_project


class _Store:
    pass


@pytest.mark.parametrize(
    ("setter", "base", "raw"),
    [
        (task_project.set_project, str, "p1"),
        (retention.set_keep_runs, int, 7),
        (task_account.set_account, str, "Work"),
    ],
    ids=["project", "keep_runs", "account"],
)
def test_setting_does_not_outlive_its_store(
    setter: Callable[..., Any], base: type, raw: Any
) -> None:
    freed: list[bool] = []

    class _Tracked(base):  # type: ignore[misc, valid-type]
        def __del__(self) -> None:
            freed.append(True)

    store = _Store()
    setter(store, "task_1", _Tracked(raw))
    gc.collect()
    assert not freed, "the setting must live as long as its store"

    del store
    gc.collect()
    assert freed, "the setting outlived its store"
