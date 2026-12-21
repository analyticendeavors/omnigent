"""Tests for the transient ``external_session_suggestion`` session event."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import httpx
import pytest

from omnigent.server.routes._sessions import ae_session_suggestion
from omnigent.server.routes._sessions import helpers as session_helpers
from omnigent.server.routes._sessions.common import _session_status_cache
from tests.server.helpers import create_test_agent

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _reset_held_suggestions(monkeypatch: pytest.MonkeyPatch) -> Any:
    # Unset means memory-only, so no test here writes outside tmp_path.
    monkeypatch.delenv("OMNIGENT_ADMIN_CREDENTIALS_PATH", raising=False)
    ae_session_suggestion.reset_for_tests()
    yield
    ae_session_suggestion.reset_for_tests()


@pytest.fixture
def store_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Anchor the data directory in ``tmp_path`` and return the suggestion directory."""
    monkeypatch.setenv("OMNIGENT_ADMIN_CREDENTIALS_PATH", str(tmp_path / "admin-credentials"))
    return tmp_path / "ae-session-suggestions"


def _event(session_id: str, *lines: str) -> dict[str, Any]:
    return {
        "type": "session.suggestion",
        "sequence_number": None,
        "conversation_id": session_id,
        "suggestion": lines[0],
        "suggestions": list(lines),
    }


def _write_entry(store_dir: Path, session_id: str, stored_at: float, event: Any) -> Path:
    store_dir.mkdir(parents=True, exist_ok=True)
    path = store_dir / f"{session_id}.json"
    path.write_text(json.dumps({"stored_at": stored_at, "event": event}))
    return path


def _post(client: httpx.AsyncClient, session_id: str, data: dict[str, Any]) -> Any:
    return client.post(
        f"/v1/sessions/{session_id}/events",
        json={"type": "external_session_suggestion", "data": data},
    )


async def _session_with_capture(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> tuple[str, list[tuple[str, dict[str, Any]]]]:
    """Create a session and capture what the route publishes to its stream."""
    published: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(
        "omnigent.server.routes.sessions.session_stream.publish",
        lambda session_id, event: published.append((session_id, event)),
    )
    agent = await create_test_agent(client)
    resp = await client.post("/v1/sessions", json={"agent_id": agent["id"]})
    assert resp.status_code == 201, resp.text
    return resp.json()["id"], published


async def test_suggestion_is_published_as_a_transient_session_suggestion(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The ranked prompts reach the stream as ``session.suggestion`` and nothing persists."""
    session_id, published = await _session_with_capture(client, monkeypatch)

    for data in (
        {"suggestion": "  Open a draft PR ", "suggestions": ["  Open a draft PR ", "Ship it"]},
        {"suggestion": "Run the tests"},
        {"suggestion": None, "suggestions": None},
    ):
        resp = await client.post(
            f"/v1/sessions/{session_id}/events",
            json={"type": "external_session_suggestion", "data": data},
        )
        assert resp.status_code == 202, resp.text
        assert resp.json() == {"queued": False}

    # The null post cleared what the earlier posts held.
    assert ae_session_suggestion.snapshot_for(session_id) == []
    assert published == [
        (
            session_id,
            {
                "type": "session.suggestion",
                "sequence_number": None,
                "conversation_id": session_id,
                "suggestion": "Open a draft PR",
                "suggestions": ["Open a draft PR", "Ship it"],
            },
        ),
        (
            session_id,
            {
                "type": "session.suggestion",
                "sequence_number": None,
                "conversation_id": session_id,
                "suggestion": "Run the tests",
                "suggestions": ["Run the tests"],
            },
        ),
        (
            session_id,
            {
                "type": "session.suggestion",
                "sequence_number": None,
                "conversation_id": session_id,
                "suggestion": None,
                "suggestions": None,
            },
        ),
    ]
    items = await client.get(f"/v1/sessions/{session_id}/items")
    assert items.status_code == 200, items.text
    assert items.json()["data"] == []


async def test_latest_suggestion_is_held_for_replay(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A post is held in memory and ``snapshot_for`` returns the newest event."""
    session_id, _ = await _session_with_capture(client, monkeypatch)

    assert ae_session_suggestion.snapshot_for(session_id) == []
    assert (await _post(client, session_id, {"suggestions": ["One", "Two"]})).status_code == 202
    assert (await _post(client, session_id, {"suggestion": "Newest"})).status_code == 202

    assert ae_session_suggestion.snapshot_for(session_id) == [
        {
            "type": "session.suggestion",
            "sequence_number": None,
            "conversation_id": session_id,
            "suggestion": "Newest",
            "suggestions": ["Newest"],
        }
    ]


async def test_suggestion_posted_while_running_is_published_but_not_held(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The web drops a guess that lands mid-turn, so the server does not replay it."""
    session_id, published = await _session_with_capture(client, monkeypatch)
    monkeypatch.setitem(_session_status_cache, session_id, "running")

    assert (await _post(client, session_id, {"suggestion": "Too late"})).status_code == 202

    assert len(published) == 1
    assert ae_session_suggestion.snapshot_for(session_id) == []


async def test_running_status_forgets_the_held_suggestion(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A new turn drops the guess even when no harness posts a clear (Codex)."""
    session_id, _ = await _session_with_capture(client, monkeypatch)
    assert (await _post(client, session_id, {"suggestion": "Stale soon"})).status_code == 202
    assert ae_session_suggestion.snapshot_for(session_id) != []

    session_helpers._publish_status(session_id, "running")

    assert ae_session_suggestion.snapshot_for(session_id) == []


async def test_guess_read_before_a_running_edge_is_not_stored() -> None:
    """A status read that began before ``forget`` ran must not store a stale guess."""
    observed_at = time.monotonic()
    ae_session_suggestion.forget("conv_race")

    ae_session_suggestion._remember("conv_race", {"conversation_id": "conv_race"}, observed_at)

    assert ae_session_suggestion.snapshot_for("conv_race") == []


async def test_held_suggestion_expires_after_seven_days(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    session_id, _ = await _session_with_capture(client, monkeypatch)
    assert (await _post(client, session_id, {"suggestion": "Old"})).status_code == 202
    assert ae_session_suggestion.snapshot_for(session_id) != []

    stored_at = ae_session_suggestion._latest[session_id][0]
    assert ae_session_suggestion._MAX_AGE_S == 7 * 24 * 3600
    monkeypatch.setattr(
        ae_session_suggestion.time,
        "time",
        lambda: stored_at + ae_session_suggestion._MAX_AGE_S + 1,
    )

    assert ae_session_suggestion.snapshot_for(session_id) == []
    assert session_id not in ae_session_suggestion._latest


async def test_held_suggestions_are_capped_oldest_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(ae_session_suggestion, "_MAX_SESSIONS", 2)
    for sid in ("conv_a", "conv_b", "conv_c"):
        ae_session_suggestion._remember(sid, {"conversation_id": sid}, time.monotonic())

    assert ae_session_suggestion.snapshot_for("conv_a") == []
    assert ae_session_suggestion.snapshot_for("conv_b") != []
    assert ae_session_suggestion.snapshot_for("conv_c") != []


@pytest.mark.parametrize(
    "data",
    [
        {"suggestion": ""},
        {"suggestion": "   "},
        {"suggestion": 7},
        {"suggestion": "x" * 121},
        {"suggestion": "two\nlines"},
        {"suggestions": []},
        {"suggestions": "Open a PR"},
        {"suggestions": ["a", "b", "c", "d"]},
        {"suggestions": ["Open a PR", "x" * 121]},
        {"suggestions": ["Open a PR", "  "]},
    ],
)
async def test_suggestion_rejects_bad_shapes(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, data: dict[str, Any]
) -> None:
    """A bad guess (empty, mistyped, overlong, two lines) or list is a 400; nothing publishes."""
    session_id, published = await _session_with_capture(client, monkeypatch)

    resp = await client.post(
        f"/v1/sessions/{session_id}/events",
        json={"type": "external_session_suggestion", "data": data},
    )
    assert resp.status_code == 400, resp.text
    assert "external_session_suggestion" in resp.text
    assert published == []


async def test_suggestion_for_an_unknown_session_is_not_found(client: httpx.AsyncClient) -> None:
    """The event goes through the same session lookup as its siblings."""
    resp = await client.post(
        "/v1/sessions/conv_does_not_exist/events",
        json={"type": "external_session_suggestion", "data": {"suggestion": None}},
    )
    assert resp.status_code == 404, resp.text


async def test_held_suggestion_survives_a_restart(store_dir: Path) -> None:
    ae_session_suggestion._remember("conv_a", _event("conv_a", "One", "Two"), time.monotonic())
    assert (store_dir / "conv_a.json").exists()

    ae_session_suggestion.reset_for_tests()  # a restart: memory gone, files stay

    assert ae_session_suggestion.snapshot_for("conv_a") == [_event("conv_a", "One", "Two")]


async def test_forget_and_running_remove_the_file(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, store_dir: Path
) -> None:
    session_id, _ = await _session_with_capture(client, monkeypatch)
    assert (await _post(client, session_id, {"suggestion": "Keep"})).status_code == 202
    assert (store_dir / f"{session_id}.json").exists()
    ae_session_suggestion.forget(session_id)
    assert not (store_dir / f"{session_id}.json").exists()

    assert (await _post(client, session_id, {"suggestion": "Again"})).status_code == 202
    assert (store_dir / f"{session_id}.json").exists()
    session_helpers._publish_status(session_id, "running")
    assert not (store_dir / f"{session_id}.json").exists()

    ae_session_suggestion.reset_for_tests()
    assert ae_session_suggestion.snapshot_for(session_id) == []


async def test_expired_file_is_not_replayed_and_is_deleted(store_dir: Path) -> None:
    old = time.time() - ae_session_suggestion._MAX_AGE_S - 60
    path = _write_entry(store_dir, "conv_old", old, _event("conv_old", "Old"))

    assert ae_session_suggestion.snapshot_for("conv_old") == []
    assert not path.exists()


async def test_future_stored_at_is_clamped(store_dir: Path) -> None:
    _write_entry(store_dir, "conv_f", time.time() + 10**9, _event("conv_f", "Future"))

    assert ae_session_suggestion.snapshot_for("conv_f") != []
    assert ae_session_suggestion._latest["conv_f"][0] <= time.time()
    on_disk = json.loads((store_dir / "conv_f.json").read_text())
    assert on_disk["stored_at"] <= time.time()


async def test_bad_files_are_ignored_and_deleted(store_dir: Path) -> None:
    now = time.time()
    store_dir.mkdir(parents=True)
    corrupt = store_dir / "conv_corrupt.json"
    corrupt.write_text("{not json")
    other = _write_entry(store_dir, "conv_other", now, _event("conv_someone_else", "Hi"))
    shape = _write_entry(
        store_dir, "conv_shape", now, {**_event("conv_shape", "Hi"), "suggestion": "Mismatch"}
    )
    two_lines = _write_entry(store_dir, "conv_lines", now, _event("conv_lines", "a\nb"))
    bool_time = _write_entry(store_dir, "conv_bool", True, _event("conv_bool", "Hi"))
    stray_tmp = (
        store_dir / f"{ae_session_suggestion._TMP_PREFIX}x{ae_session_suggestion._TMP_SUFFIX}"
    )
    stray_tmp.write_text("half")
    unrelated = store_dir / "notes.txt"
    unrelated.write_text("keep me")
    _write_entry(store_dir, "conv_good", now, _event("conv_good", "Fine"))

    assert ae_session_suggestion.snapshot_for("conv_good") == [_event("conv_good", "Fine")]
    for path in (corrupt, other, shape, two_lines, bool_time, stray_tmp):
        assert not path.exists(), path
    assert unrelated.exists()
    for sid in ("conv_corrupt", "conv_other", "conv_shape", "conv_lines", "conv_bool"):
        assert ae_session_suggestion.snapshot_for(sid) == []


async def test_nothing_is_written_when_the_data_dir_is_not_anchored(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    ae_session_suggestion._remember("conv_a", _event("conv_a", "One"), time.monotonic())

    assert ae_session_suggestion.snapshot_for("conv_a") != []
    assert list(tmp_path.iterdir()) == []


async def test_unsafe_session_id_stays_memory_only(store_dir: Path) -> None:
    ae_session_suggestion._remember("../evil", _event("../evil", "One"), time.monotonic())

    assert ae_session_suggestion.snapshot_for("../evil") != []
    assert not store_dir.exists() or list(store_dir.iterdir()) == []


async def test_cap_eviction_removes_the_evicted_file(
    monkeypatch: pytest.MonkeyPatch, store_dir: Path
) -> None:
    monkeypatch.setattr(ae_session_suggestion, "_MAX_SESSIONS", 2)
    for sid in ("conv_a", "conv_b", "conv_c"):
        ae_session_suggestion._remember(sid, _event(sid, "x"), time.monotonic())

    assert sorted(p.name for p in store_dir.iterdir()) == ["conv_b.json", "conv_c.json"]


async def test_load_keeps_only_the_newest_within_the_cap(
    monkeypatch: pytest.MonkeyPatch, store_dir: Path
) -> None:
    monkeypatch.setattr(ae_session_suggestion, "_MAX_SESSIONS", 2)
    now = time.time()
    for i, sid in enumerate(("conv_a", "conv_b", "conv_c")):
        _write_entry(store_dir, sid, now - 100 + i, _event(sid, "x"))

    assert ae_session_suggestion.snapshot_for("conv_b") != []
    assert not (store_dir / "conv_a.json").exists()
    assert (store_dir / "conv_c.json").exists()


async def test_disk_error_on_write_keeps_the_route_and_memory_working(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, store_dir: Path
) -> None:
    session_id, _ = await _session_with_capture(client, monkeypatch)

    def _boom(*_args: Any, **_kwargs: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(os, "replace", _boom)

    assert (await _post(client, session_id, {"suggestion": "Still here"})).status_code == 202
    assert ae_session_suggestion.snapshot_for(session_id)[0]["suggestion"] == "Still here"
    # The failed write left no temp file behind.
    assert not store_dir.exists() or list(store_dir.iterdir()) == []


async def test_forget_removes_a_file_that_memory_does_not_hold(store_dir: Path) -> None:
    ae_session_suggestion.snapshot_for("conv_none")  # load once, the directory is empty
    path = _write_entry(store_dir, "conv_x", time.time(), _event("conv_x", "Hi"))
    assert "conv_x" not in ae_session_suggestion._latest

    ae_session_suggestion.forget("conv_x")

    assert not path.exists()


async def test_unreadable_file_is_kept_and_the_rest_load(
    monkeypatch: pytest.MonkeyPatch, store_dir: Path
) -> None:
    now = time.time()
    bad = _write_entry(store_dir, "conv_bad", now, _event("conv_bad", "Hi"))
    _write_entry(store_dir, "conv_ok", now, _event("conv_ok", "Fine"))
    real_open = Path.open

    def _open(self: Path, *args: Any, **kwargs: Any) -> Any:
        if self.name == "conv_bad.json":
            raise OSError("io error")
        return real_open(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", _open)

    assert ae_session_suggestion.snapshot_for("conv_ok") != []
    assert bad.exists()
    assert ae_session_suggestion.snapshot_for("conv_bad") == []


async def test_only_regular_files_load(tmp_path: Path, store_dir: Path) -> None:
    target = _write_entry(
        tmp_path / "elsewhere", "conv_target", time.time(), _event("conv_l", "Hi")
    )
    store_dir.mkdir(parents=True, exist_ok=True)
    link = store_dir / "conv_l.json"
    link.symlink_to(target)
    if hasattr(os, "mkfifo"):
        os.mkfifo(store_dir / "conv_p.json")

    assert ae_session_suggestion.snapshot_for("conv_l") == []
    assert ae_session_suggestion.snapshot_for("conv_p") == []
    assert link.is_symlink()
    assert target.exists()
    if hasattr(os, "mkfifo"):
        assert (store_dir / "conv_p.json").exists()
