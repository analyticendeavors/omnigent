"""``tracked_only`` answers from the session's registry: no gh, no git, no write."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest

from omnigent.host.frames import HostFsRequestFrame
from omnigent.runner import create_runner_app, pr_resource
from omnigent.runner import github_resource as github
from omnigent.runner.session_prs import PullRequestRef, SessionPrRegistry
from tests.host.test_connect import _cleanup_host, _make_host_process
from tests.runner.helpers import NullServerClient

PATH = "/v1/sessions/session/resources/github"
SHORT = {"tracked_only": "true"}


def url(number: int) -> str:
    return f"https://github.com/example/one/pull/{number}"


@pytest.fixture
def registry(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SessionPrRegistry:
    """130 tracked pull requests whose titles are all due for a new look."""
    monkeypatch.setenv("OMNIGENT_DATA_DIR", str(tmp_path))
    held = SessionPrRegistry("session")
    refs = [PullRequestRef.from_url(url(n)) for n in range(1, 131)]
    held.record(refs[:1], relationship="attached", source="user", timestamp=1)
    held.record(refs[1:], relationship="created", source="test", timestamp=2)
    held.update_titles({url(1): "First"}, timestamp=1)
    return held


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    """Counts every way the panel reaches gh or git."""
    seen: list[Any] = []

    def git_output(*args: Any, **_kwargs: Any) -> tuple[int, str]:
        seen.append(args)
        return 1, ""

    def count(*args: Any, **_kwargs: Any) -> tuple[int, str, str]:
        seen.append(args)
        return 1, "", "not signed in"

    monkeypatch.setattr(github.shutil, "which", lambda _: "/bin/gh")
    monkeypatch.setattr(github, "_gh", count)
    monkeypatch.setattr(github, "_git", count)
    monkeypatch.setattr(pr_resource, "_git_output", git_output)
    return seen


@pytest.fixture
def host() -> Iterator[Any]:
    process = _make_host_process()
    yield process
    _cleanup_host(process)


def runner(root: Path) -> httpx.AsyncClient:
    app = create_runner_app(
        runner_workspace=root,
        server_client=NullServerClient(),  # type: ignore[arg-type]
    )
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://runner")


def ask(host: Any, workspace: Path, **params: Any) -> Any:
    return host._handle_fs_request(
        HostFsRequestFrame(
            request_id="r",
            op="github_info",
            workspace=str(workspace),
            session_id="session",
            params=params,
        )
    )


async def test_sixty_reads_of_130_pull_requests_run_nothing(
    tmp_path: Path, registry: SessionPrRegistry, calls: list[Any]
) -> None:
    before = registry.path.read_bytes()
    async with runner(tmp_path) as client:
        for _ in range(60):
            response = await client.get(PATH, params=SHORT)
    assert response.status_code == 200 and calls == []
    body = response.json()
    assert body["tracked_only"] is True and len(body["prs"]) == 130
    by_url = {entry["url"]: entry for entry in body["prs"]}
    first, second = by_url[url(1)], by_url[url(2)]
    assert (first["relationship"], first["title"]) == ("attached", "First")
    assert (second["relationship"], second["title"]) == ("created", None)
    assert registry.path.read_bytes() == before


async def test_without_the_flag_the_panel_still_asks(
    tmp_path: Path, registry: SessionPrRegistry, calls: list[Any]
) -> None:
    async with runner(tmp_path) as client:
        response = await client.get(PATH)
    assert response.status_code == 200 and calls
    assert "tracked_only" not in response.json() and len(response.json()["prs"]) == 130


async def test_an_unreadable_registry_is_an_error_never_an_empty_list(
    tmp_path: Path, registry: SessionPrRegistry, host: Any
) -> None:
    registry.path.write_text("{broken")
    async with runner(tmp_path) as client:
        full = await client.get(PATH)
        short = await client.get(PATH, params=SHORT)
    assert full.status_code == short.status_code == 400
    offline, offline_short = ask(host, tmp_path), ask(host, tmp_path, **SHORT)
    assert offline_short.status == "error"
    assert offline_short.error_status == offline.error_status


async def test_a_host_serves_the_list_and_a_missing_workspace_is_a_404(
    tmp_path: Path, registry: SessionPrRegistry, calls: list[Any], host: Any
) -> None:
    result = ask(host, tmp_path, **SHORT)
    assert result.status == "ok" and len(result.payload["prs"]) == 130
    assert result.payload["tracked_only"] is True and calls == []
    for params in ({}, SHORT):
        gone = ask(host, tmp_path / "gone", **params)
        assert (gone.status, gone.error_status) == ("error", 404)


async def test_a_chat_with_no_registry_tracks_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, calls: list[Any]
) -> None:
    monkeypatch.setenv("OMNIGENT_DATA_DIR", str(tmp_path / "data"))
    async with runner(tmp_path) as client:
        response = await client.get(PATH, params=SHORT)
    assert response.json()["prs"] == [] and calls == []
