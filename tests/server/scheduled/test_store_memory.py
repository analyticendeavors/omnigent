"""In-memory task settings (stores without a database) end with their store.

They were once held in module dicts keyed by ``id(store)``. CPython reuses a
freed address, so a later fake store could read an earlier test's setting.
The "tables are created" mark of an engine had the same flaw.
"""

from __future__ import annotations

import gc
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from sqlalchemy import create_engine, inspect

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


@pytest.mark.parametrize(
    ("module", "table"),
    [
        (task_project, task_project._project_table),
        (retention, retention._retention_table),
        (task_account, task_account._account_table),
    ],
    ids=["project", "keep_runs", "account"],
)
def test_ready_mark_ends_with_its_engine(
    module: ModuleType, table: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A mark left behind made a new engine at the same address skip its table."""
    monkeypatch.setattr("omnigent.db.utils.get_or_create_engine", create_engine)
    store = _Store()
    gc.collect()
    before = len(module._ready_engines)

    store.storage_location = f"sqlite:///{tmp_path}/a.db"  # type: ignore[attr-defined]
    engine = module._engine_for(store)
    assert inspect(engine).has_table(table.name)
    assert len(module._ready_engines) == before + 1

    engine.dispose()
    del engine
    gc.collect()
    assert len(module._ready_engines) == before, "the mark outlived its engine"
