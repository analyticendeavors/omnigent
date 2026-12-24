"""Shared titles and rate limit stops in :mod:`omnigent.runner._ae_pr_cache`."""

from __future__ import annotations

import errno
import json
import multiprocessing
import os
import stat
import subprocess
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest

from omnigent.runner import _ae_gh_auth_cache as auth
from omnigent.runner import _ae_pr_cache as cache
from omnigent.runner import github_resource, pr_resource
from omnigent.runner.git_providers.github import _with_provider_fields
from omnigent.runner.session_prs import PullRequestRef

_PRIMARY = "GraphQL: API rate limit already exceeded for user ID 1. token ghp_secret0000"
_SECONDARY = "You have exceeded a secondary rate limit. Please wait."
_STOPPED = "GitHub's hourly limit is used up. Try again after "


class _Clock:
    now = 1_700_000_000.0

    def __call__(self) -> float:
        return self.now


class _Gh:
    """A counting fake of the ``gh`` subprocess, under :func:`github_resource._gh`."""

    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.states: dict[str, str] = {}
        self.error = ""
        self.code: int | None = 1
        self.delay = 0.0
        self.log: Path | None = None

    def __call__(self, argv: Sequence[str], **_: Any) -> tuple[int | None, str, str]:
        args = list(argv[1:])
        self.calls.append(args)
        if args[0] == "auth":
            return 1, "", ""
        if self.log:
            with self.log.open("a") as handle:
                handle.write(f"{args[:3]}\n")
        time.sleep(self.delay)
        if self.error:
            return self.code, "", self.error
        number = args[2] if args[:2] == ["pr", "view"] else ""
        state = self.states.get(number, "OPEN")
        return 0, json.dumps({"title": f"PR {number}", "state": state}), ""


@pytest.fixture
def hosts(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The memory on, in a private cache and gh dir, logged in as ``alice``."""
    monkeypatch.setenv("OMNIGENT_GH_PR_CACHE", "1")
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("GH_CONFIG_DIR", str(tmp_path))
    for name in (*auth._TOKEN_VARS, "IS_SANDBOX", "GH_HOST"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr("omnigent.config.github_account_preference", lambda _key: None)
    monkeypatch.setattr(github_resource.shutil, "which", lambda _name: "/usr/bin/gh")
    monkeypatch.setattr(github_resource, "_list_accounts", lambda _root: (True, []))
    path = tmp_path / "hosts.yml"
    path.write_text("github.com:\n    user: alice\n")
    return path


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> _Clock:
    clock = _Clock()
    monkeypatch.setattr(cache, "_now", clock)
    return clock


@pytest.fixture
def gh(hosts: Path, monkeypatch: pytest.MonkeyPatch) -> _Gh:
    fake = _Gh()
    real = github_resource._run

    def run(argv: list[str], **kwargs: Any) -> tuple[int | None, str, str]:
        return fake(argv, **kwargs) if argv[0] == "gh" else real(argv, **kwargs)

    monkeypatch.setattr(github_resource, "_run", run)
    return fake


def _ref(number: int) -> PullRequestRef:
    return PullRequestRef.from_url(f"https://github.com/acme/repo/pull/{number}")


def _title(number: int) -> str | None:
    return github_resource._pr_title_before(".", _ref(number), time.monotonic() + 30)[0]


def _view(number: int) -> dict[str, Any]:
    return github_resource._reference_info(".", _ref(number))


def _login() -> str:
    return cache._reference(".", _ref(1))[0]


def _stop() -> dict[str, Any]:
    return cache._state("stops", _login())


@pytest.mark.parametrize(
    ("state", "kept"), [("MERGED", 7 * 86400), ("CLOSED", 86400), ("OPEN", 900)]
)
def test_title_lifetimes(gh: _Gh, clock: _Clock, state: str, kept: int) -> None:
    gh.states["1"] = state
    assert _title(1) == "PR 1"
    clock.now += kept - 1
    assert _title(1) == "PR 1"
    assert len(gh.calls) == 1
    clock.now += 2
    _title(1)
    assert len(gh.calls) == 2


def test_the_full_view_always_asks_and_keeps_no_text(gh: _Gh) -> None:
    for _ in range(2):
        assert _view(1)["pr"]["title"] == "PR 1"
    assert len(gh.calls) == 2
    assert _title(1) == "PR 1"  # from the view
    assert len(gh.calls) == 2
    assert "view" not in cache._path().read_text()


def test_failed_titles_wait_double_and_attach_clears(gh: _Gh, clock: _Clock) -> None:
    gh.error = "something broke"
    for wait in (60, 120, 240, 480, 960, 1920, 3600, 3600):
        before = len(gh.calls)
        assert _title(1) is None
        clock.now += wait - 1
        assert _title(1) is None
        assert len(gh.calls) == before + 1
        clock.now += 1
    _title(1)
    gh.error = ""
    github_resource._verify_pr_access(".", _ref(1))
    assert _title(1) == "PR 1"


@pytest.mark.parametrize(
    "error",
    [
        _PRIMARY,
        _SECONDARY,
        "HTTP 403: API rate limit exceeded for 192.0.2.1.",
        "You have triggered an abuse detection mechanism.",
    ],
)
def test_github_limit_sentences_stop(gh: _Gh, clock: _Clock, error: str) -> None:
    gh.error = error
    info = _view(1)
    assert info["pr"] is None and "authenticated" not in info
    assert info["warnings"][0].startswith(_STOPPED)
    assert _with_provider_fields(info)["auth"]["authenticated"] is True  # no sign-in advice
    calls = len(gh.calls)
    assert _view(2)["warnings"][0].startswith(_STOPPED)
    assert _title(3) is None
    with pytest.raises(ValueError, match="limit is used up"):
        github_resource._verify_pr_access(".", _ref(4))
    assert len(gh.calls) == calls


@pytest.mark.parametrize(
    "error",
    [
        'no pull requests found for branch "fix/rate_limited"',
        'no pull requests found for branch "api-rate-limit-exceeded"',
        "Could not resolve to a Repository with the name 'x/rate_limited'.",
    ],
)
def test_names_are_not_limits(gh: _Gh, error: str) -> None:
    gh.error = error
    assert "warnings" not in _view(1)
    assert _title(1) is None
    assert not _stop().get("until")


def test_stop_doubles_and_the_test_settles_it(gh: _Gh, clock: _Clock) -> None:
    gh.error = _PRIMARY
    _view(1)
    for delay in (300, 600, 900, 900):
        clock.now += delay - 1
        calls = len(gh.calls)
        _view(1)
        assert len(gh.calls) == calls
        clock.now += 1
        _view(1)  # the one test, refused again
        _view(2)
        assert len(gh.calls) == calls + 1
    for code, error in ((None, "timed out"), (1, "error connecting to api.github.com")):
        clock.now = _stop()["until"]
        gh.code, gh.error = code, error
        _view(1)
        assert _stop()["until"] == clock.now + 60
    clock.now += 60
    gh.code, gh.error = 1, "HTTP 404: Not Found"
    assert "warnings" not in _view(1)
    assert not _stop()["until"]


def test_a_dead_tester_is_replaced(gh: _Gh, clock: _Clock) -> None:
    gh.error = _PRIMARY
    _view(1)
    clock.now += 300
    assert cache._claim(_login(), None) == (None, True)  # claims, then dies
    assert cache._claim(_login(), None)[0] == clock.now + 30
    clock.now += 30
    assert cache._claim(_login(), None) == (None, True)


@pytest.mark.parametrize("bad", [1e18, float("inf"), float("nan"), -5, "soon", True, 10**400])
def test_impossible_times_are_not_set(gh: _Gh, clock: _Clock, bad: object) -> None:
    gh.error = _PRIMARY
    _view(1)
    data = json.loads(cache._path().read_text())
    data["stops"][_login()].update(until=bad, probe_until=bad, delay=bad)
    cache._path().write_text(json.dumps(data))
    gh.error = ""
    assert "warnings" not in _view(1)


def test_clock_set_back_never_stops_longer(gh: _Gh, clock: _Clock) -> None:
    gh.error = _PRIMARY
    _view(1)
    gh.error = ""
    clock.now -= 3600
    assert "warnings" not in _view(1)


def test_without_the_lock_nothing_is_written_or_claimed(
    gh: _Gh, clock: _Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    gh.error = _PRIMARY
    _view(1)
    clock.now += 300
    before = cache._path().read_bytes()
    monkeypatch.setattr(auth, "_LOCK_WAIT_SECONDS", 0.2)
    with auth._locked(cache._path(), None) as held:
        assert held
        started = time.monotonic()
        assert cache._claim(_login(), None)[0] is not None
        assert _title(2) is None
        assert time.monotonic() - started < 2
    assert cache._path().read_bytes() == before


def test_title_deadline_caps_the_lock_wait(gh: _Gh) -> None:
    with auth._locked(cache._path(), None):
        started = time.monotonic()
        github_resource._pr_title_before(".", _ref(1), time.monotonic() + 0.3)
        assert time.monotonic() - started < 2


def _child(kind: str, start: Any) -> None:
    start.wait()
    if kind == "title":
        assert _title(1) == "PR 1"
    else:
        _view(1)


@pytest.mark.parametrize("kind", ["title", "tester"])
def test_two_processes_make_one_call(gh: _Gh, clock: _Clock, tmp_path: Path, kind: str) -> None:
    if kind == "tester":
        gh.error = _PRIMARY
        _view(1)
        clock.now += 300
        gh.error = ""
    gh.log, gh.delay = tmp_path / "calls", 0.5
    context = multiprocessing.get_context("fork")
    start = context.Event()
    children = [context.Process(target=_child, args=(kind, start)) for _ in range(2)]
    for child in children:
        child.start()
    start.set()
    for child in children:
        child.join(20)
    assert [child.exitcode for child in children] == [0, 0]
    assert len(gh.log.read_text().splitlines()) == 1


def test_logins_and_hosts_do_not_share_and_file_holds_no_secret(
    gh: _Gh, hosts: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _title(1)
    hosts.write_text("github.com:\n    user: bob\n")
    _title(1)
    monkeypatch.setenv("GH_TOKEN", "ghp_envsecret000")
    _title(1)
    assert len(gh.calls) == 3
    assert cache._login("github.com", "x") != cache._login("ghe.example.com", "x")
    text = cache._path().read_text()
    for secret in ("ghp_", "secret", "alice", "bob"):
        assert secret not in text
    assert stat.S_IMODE(cache._path().stat().st_mode) == 0o600


def test_sandbox_key_survives_a_rewrite(hosts: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("IS_SANDBOX", "1")
    first = cache._login("github.com", None)
    hosts.write_text("github.com:\n    user: alice\n    oauth_token: rotated\n")
    assert cache._login("github.com", None) == first


def test_preferred_account_uses_one_token_or_stores_nothing(
    gh: _Gh, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("omnigent.config.github_account_preference", lambda _key: "carol")
    tokens: list[str | None] = ["tok-carol", "tok-other"]
    seen: list[str | None] = []
    monkeypatch.setattr(github_resource, "_gh_auth_token", lambda *_a: tokens.pop(0))
    monkeypatch.setattr(
        github_resource,
        "_gh",
        lambda _argv, **kw: seen.append(kw.get("token")) or (0, '{"title": "T"}', ""),
    )
    assert _title(1) == "T"
    assert seen == ["tok-carol"]
    cache._path().unlink()
    tokens[:] = [None, "tok-carol"]
    assert _title(1) == "T"
    assert not cache._path().exists()


@pytest.mark.parametrize(
    "error",
    [
        "HTTP 404: Not Found",
        "HTTP 401: Bad credentials",
        "HTTP 403: Resource protected by organization SAML enforcement.",
        "GraphQL: Could not resolve to a PullRequest with the number of 1.",
    ],
)
def test_lost_access_drops_the_title(gh: _Gh, clock: _Clock, error: str) -> None:
    _title(1)
    clock.now += 901
    gh.error = error
    assert _title(1) is None
    assert "PR 1" not in cache._path().read_text()


def test_outage_keeps_the_title(gh: _Gh, clock: _Clock) -> None:
    _title(1)
    clock.now += 901
    gh.error = "error connecting to api.github.com"
    assert _title(1) == "PR 1"


def test_off_switch(gh: _Gh, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OMNIGENT_GH_PR_CACHE", "0")
    _title(1)
    _title(1)
    assert len(gh.calls) == 2
    assert not cache._path().exists()


@pytest.mark.parametrize(
    "content", ["{not json", "[1]", '{"entries": 3, "stops": {"a": 1}}', "\x00"]
)
def test_corrupt_file_is_no_memory(gh: _Gh, content: str) -> None:
    cache._path().parent.mkdir(parents=True)
    cache._path().write_text(content)
    assert _title(1) == "PR 1"
    assert _title(1) == "PR 1"
    assert len(gh.calls) == 1


@pytest.mark.parametrize("kind", ["link", "fifo", "folder"])
def test_only_a_regular_own_file_is_used(gh: _Gh, tmp_path: Path, kind: str) -> None:
    path = cache._path()
    path.parent.mkdir(parents=True)
    target = tmp_path / "elsewhere"
    target.write_text("{}")
    {"link": lambda: path.symlink_to(target), "fifo": lambda: os.mkfifo(path),
     "folder": path.mkdir}[kind]()  # fmt: skip
    assert _title(1) == "PR 1"
    assert _title(1) == "PR 1"
    assert len(gh.calls) == 2
    assert target.read_text() == "{}"


@pytest.mark.skipif(os.geteuid() == 0, reason="root ignores folder permissions")
def test_read_only_folder_is_no_memory(gh: _Gh) -> None:
    folder = cache._path().parent
    folder.mkdir(parents=True)
    folder.chmod(0o500)
    try:
        assert _title(1) == "PR 1"
        assert _title(1) == "PR 1"
        assert len(gh.calls) == 2
    finally:
        folder.chmod(0o700)


def _branch(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    answers: dict[str, tuple[int | None, str, str]],
    head: str = "topic",
) -> tuple[dict[str, Any], list[str]]:
    calls: list[str] = []
    git = {"rev-parse": head, "config": "origin", "remote": "git@github.com:acme/repo.git"}
    monkeypatch.setattr(github_resource, "_git", lambda argv, **_kw: (0, git[argv[0]], ""))
    monkeypatch.setattr(github_resource, "_workspace_key", lambda _root: None)

    def run(argv: list[str], **_kwargs: Any) -> tuple[int | None, str, str]:
        name = " ".join(argv[1:3]) if argv[1] != "api" else "api"
        calls.append(name)
        return answers.get(name, (1, "", ""))

    monkeypatch.setattr(github_resource, "_run", run)
    return github_resource._workspace_github_info(str(tmp_path)), calls


_REPO = (0, '{"nameWithOwner": "acme/repo"}', "")


def test_a_refused_branch_lookup_asks_nothing_more(
    hosts: Path, clock: _Clock, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    answers = {"pr view": (1, "", _PRIMARY), "repo view": _REPO}
    info, calls = _branch(monkeypatch, tmp_path, answers)
    assert calls == ["pr view"]
    again, later = _branch(monkeypatch, tmp_path, answers)
    assert later == []
    for each in (info, again):
        assert "authenticated" not in each and each["pr"] is None
        assert each["repo"] == {"name_with_owner": "acme/repo"}
        assert each["warnings"][0].startswith(_STOPPED)


@pytest.mark.parametrize(
    ("failure", "warned"),
    [
        ((1, "", 'no pull requests found for branch "topic"'), False),
        ((None, "", "timed out"), True),
        ((1, "", "HTTP 502: Bad Gateway"), True),
        ((1, "", "error connecting to api.github.com"), True),
    ],
)
def test_could_not_look_is_not_nothing_there(
    hosts: Path,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    failure: tuple[int | None, str, str],
    warned: bool,
) -> None:
    answers = {"pr view": failure, "repo view": _REPO}
    info, _ = _branch(monkeypatch, tmp_path, answers)
    assert info["authenticated"] is True and info["repo"] and info["pr"] is None
    assert bool(info.get("warnings")) is warned


def test_the_branch_uses_its_own_host(
    hosts: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    hosts.write_text(hosts.read_text() + "ghe.example.com:\n    user: bob\n")
    for url, host in (
        ("git@github.com:a/b.git", "github.com"),
        ("https://ghe.example.com/a/b", "ghe.example.com"),
        ("ssh://git@ghe.example.com:22/a/b", "ghe.example.com"),
        ("work:a/b", "github.com"),
        ("ssh://git@ssh.github.com:443/a/b", "github.com"),
        ("git@ssh.github.com:a/b.git", "github.com"),
        ("git@github.com-work:a/b.git", "github.com"),
        ("git@corp.ghe.com:a/b.git", "corp.ghe.com"),
    ):
        monkeypatch.setattr(github_resource, "_git", lambda _a, url=url, **_k: (0, url, ""))
        assert cache._workspace_host(str(tmp_path)) == host


def test_one_hour_of_an_open_panel(gh: _Gh, clock: _Clock) -> None:
    """130 tracked (100 merged, 10 closed, 20 open), three processes, a 5 s poll."""
    for number in range(1, 130):
        gh.states[str(number)] = "MERGED" if number < 101 else "CLOSED" if number < 111 else "OPEN"
    for tick in range(720):
        for _process in range(3):
            _view(130)  # the selected one, asked every time
            if tick % 60 == 0:  # the registry asks again after 300 s
                for number in range(1, 130):
                    _title(number)
        clock.now += 5
    # 2160 views; titles: 100 merged + 10 closed once, 19 open four times.
    assert len(gh.calls) == 2160 + 186


def test_no_remote_says_so_without_asking_gh(gh: _Gh, tmp_path: Path) -> None:
    for argv in (["init", "-q"], ["commit", "-q", "--allow-empty", "-m", "base"]):
        subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *argv],
            cwd=tmp_path,
            check=True,
        )
    info = github_resource._workspace_github_info(str(tmp_path))
    assert info["no_remote"] is True and info["repo"] is None
    assert "authenticated" not in info
    assert gh.calls == []


@pytest.mark.parametrize(
    ("error", "kept"),
    [
        ("error connecting to api.github.com", True),
        (
            "none of the git remotes configured for this repository point to a known GitHub host",
            False,
        ),
    ],
)
def test_a_failed_lookup_is_not_another_forge(
    hosts: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, error: str, kept: bool
) -> None:
    git = {"rev-parse": "topic", "config": "origin", "remote": "git@gh.work:acme/repo.git"}
    monkeypatch.setattr(github_resource, "_git", lambda argv, **_kw: (0, git[argv[0]], ""))
    monkeypatch.setattr(github_resource, "_workspace_key", lambda _root: None)
    monkeypatch.setattr(github_resource, "_list_accounts", lambda _root: (True, []))
    monkeypatch.setattr(github_resource, "_run", lambda *_a, **_kw: (1, "", error))
    resolution = pr_resource.ProviderResolution("github", "gh.work", unclaimed=True)
    info = pr_resource._workspace_info(str(tmp_path), resolution)
    assert bool(info.get("warnings")) is kept
    assert (info.get("reason") != "unsupported_remote") is kept


def test_a_detached_head_is_looked_at(
    hosts: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    error = "could not determine current branch: failed to run git: not on any branch"
    answers = {"pr view": (1, "", error), "repo view": _REPO}
    info, calls = _branch(monkeypatch, tmp_path, answers, head="HEAD")
    assert calls == ["pr view", "api", "repo view"]
    assert "warnings" not in info and info["pr"] is None
    packages = Path(__file__).parents[3] / "packages"
    monkeypatch.syspath_prepend(str(packages / "ae_omni_policies" / "src"))
    tracked_read = pytest.importorskip("ae_omni_policies.tracked_read")
    assert tracked_read._looked(_with_provider_fields(info)) is True


@pytest.mark.parametrize(
    "error",
    [
        'Post "https://api.github.com/graphql": EOF',
        'Post "https://api.github.com/graphql": context deadline exceeded',
        'Post "https://api.github.com/graphql": x509: certificate signed by unknown authority',
        "To get started with GitHub CLI, please run:  gh auth login",
    ],
)
def test_a_call_that_never_reached_github_keeps_the_stop(
    gh: _Gh, clock: _Clock, error: str
) -> None:
    gh.error = _PRIMARY
    _view(1)
    clock.now += 300
    gh.error = error
    _view(1)
    assert _stop()["until"] == clock.now + 60


@pytest.mark.parametrize("kind", ["unopenable", "no locks"])
def test_a_lock_never_had_ignores_the_stop(
    gh: _Gh, clock: _Clock, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    gh.error = _PRIMARY
    _view(1)
    clock.now += 300
    gh.error = ""
    lock = cache._path().with_suffix(".lock")
    if kind == "unopenable":
        lock.unlink()
        lock.mkdir()
    else:

        def refuse(*_args: object) -> None:
            raise OSError(errno.ENOLCK, "No locks available")

        monkeypatch.setattr(auth.fcntl, "flock", refuse)
    assert _view(1)["pr"]["title"] == "PR 1"


def test_stopped_without_a_repository_gives_no_sign_in_advice(
    hosts: Path, clock: _Clock, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(github_resource, "_commit_lookup_repo", lambda _root: None)
    info, _ = _branch(monkeypatch, tmp_path, {"pr view": (1, "", _PRIMARY)}, head="HEAD")
    # The panel reads ``available: false`` as "not available", before ``auth``.
    assert info["available"] is False and "reason" not in info
    assert _with_provider_fields(info)["auth"] is None
    assert info["warnings"][0].startswith(_STOPPED)
