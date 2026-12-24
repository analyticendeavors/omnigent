"""Pull request titles and GitHub rate limit stops, shared by every process.

- **Titles** with their state: merged kept 7 days, closed 24 hours, open 15
  minutes. A failed title lookup waits 1 minute, doubling to 1 hour, per pull
  request; a success or an attach clears it. Lost access drops the title.
- **The stop**, per login and host: a rate limit refusal stops title lookups, the
  full view, attach and the branch lookup (with its discovery) for 5 minutes,
  doubling to 15. Then one caller tests while the rest wait: any answer that is
  not a limit ends the stop, no answer adds a minute.

The full view and the branch lookup are never remembered; the changed files and
diff reads, which a person opened, are not held back. A lookup that could not ask
says so in ``warnings``, so it cannot pass for "no pull request". Nothing that
decides a merge may read the file, ``gh-pr-memory.json`` (mode 0600) in the
omnigent cache dir: titles, states and times under login hashes, never a token or
``gh`` error text. A file that is corrupt, unwritable, a link or not this user's
means no memory. ``OMNIGENT_GH_PR_CACHE=0`` turns the titles and the stop off.
"""

from __future__ import annotations

import contextlib
import functools
import hashlib
import json
import logging
import os
import re
import stat
import tempfile
import time
import zlib
from collections.abc import Callable, Iterator
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from omnigent import config
from omnigent.runner import _ae_gh_auth_cache as _auth
from omnigent.runner.session_prs import PullRequestRef

_logger = logging.getLogger(__name__)

_TITLE_SECONDS = {"MERGED": 7 * 86400.0, "CLOSED": 86400.0}
_OPEN_TITLE_SECONDS = 900.0
_FAIL_SECONDS = (60.0, 3600.0)
_STOP_SECONDS = (300.0, 900.0)
_PROBE_SECONDS = 30.0
_SILENT_SECONDS = 60.0
_KEEP_SECONDS = 7 * 86400.0
_LOCK_STRIPES = 64

# GitHub's own sentences. Each has spaces, so no branch or repository name matches.
_LIMIT = re.compile(
    r"API rate limit (already )?exceeded|You have exceeded a secondary rate limit"
    r"|abuse detection mechanism",
    re.IGNORECASE,
)
_QUOTED = re.compile(r"""(?<!\w)(["'])[^"'\n]*\1(?!\w)""")
# GitHub was not reached, or did not answer (quoted URLs are already taken out).
_SILENT = re.compile(
    r"error connecting to|could not resolve host|dial tcp|i/o timeout|TLS handshake"
    r"|connection (refused|reset)|network is unreachable|HTTP 5\d\d"
    r"|: EOF\b|context deadline exceeded|x509: |please run\W+gh auth login",
    re.IGNORECASE,
)
# This login may not see it.
_GONE = re.compile(
    r"HTTP 40[134]|Bad credentials|SAML|Resource not accessible"
    r"|Could not resolve to a (Repository|PullRequest)",
    re.IGNORECASE,
)
# gh's ways of saying there is nothing to find; anything else is "could not look".
_NO_PR = re.compile(
    r"no pull requests found|none of the git remotes|could not determine current branch"
)
_USED_UP = "GitHub's hourly limit is used up."
_NOT_ASKED = "GitHub could not be asked about this branch's pull request. Refresh to retry."

Data = dict[str, Any]
Lookup = Callable[["str | None"], "Data | None"]

_now = time.time


@dataclass
class _Look:
    """What the ``gh`` calls of one lookup said."""

    refused: bool = False
    asked: bool = False
    answered: bool = False
    gone: bool = False
    view_failed: bool = False


_look: ContextVar[_Look | None] = ContextVar("ae_pr_look", default=None)


def enabled() -> bool:
    """Whether titles and stops are on (``OMNIGENT_GH_PR_CACHE`` is not ``0``)."""
    return os.environ.get("OMNIGENT_GH_PR_CACHE", "").strip() != "0"


def blocked(argv: list[str]) -> tuple[int, str, str] | None:
    """The answer instead of running ``gh``, once this lookup met a rate limit."""
    look = _look.get()
    if look and look.refused and argv[:2] != ["auth", "token"]:
        return 1, "", "held back by a rate limit"
    return None


def note_result(argv: list[str], result: tuple[int | None, str, str]) -> None:
    """Record what one ``gh`` call said, for the lookup that made it."""
    look = _look.get()
    if look is None or argv[0] == "auth" or argv[:2] == ["repo", "set-default"]:
        return
    code, _, error = result
    look.asked = True
    error = _QUOTED.sub(" ", error or "")
    if code != 0 and _LIMIT.search(error):
        look.refused = True
        return
    look.answered |= code == 0 or (code is not None and not _SILENT.search(error))
    if code != 0:
        look.gone |= bool(_GONE.search(error))
        look.view_failed |= argv[:2] == ["pr", "view"] and not _NO_PR.search(result[2] or "")


@contextlib.contextmanager
def _looking(*, refused: bool = False) -> Iterator[_Look]:
    look = _Look(refused=refused)
    token = _look.set(look)
    try:
        yield look
    finally:
        _look.reset(token)


def _gh_hosts() -> dict[str, Any]:
    """``hosts.yml``, the hosts ``gh`` is logged in to; empty when unreadable."""
    try:
        data = yaml.safe_load((Path(_auth._gh_config_dir()) / "hosts.yml").read_text("utf-8"))
    except (OSError, ValueError, yaml.YAMLError):
        return {}
    return data if isinstance(data, dict) else {}


def _login(host: str, preferred: str | None) -> str:
    """Hash naming whose answers these are (see the module docstring)."""
    name = f"login:{preferred}" if preferred else ""
    if not name and (os.environ.get("IS_SANDBOX") or "").strip() != "1":
        github = host == "github.com" or host.endswith(".ghe.com")
        variables = _auth._TOKEN_VARS[:2] if github else _auth._TOKEN_VARS[2:]
        value = next((os.environ[v] for v in variables if os.environ.get(v)), None)
        name = f"env:{value}" if value else ""
    if not name:
        try:
            name = f"login:{_gh_hosts()[host]['user']}"
        except (KeyError, TypeError):
            name = f"auth:{_auth._key()}"
    return hashlib.sha256(f"{host}:{name}".encode(errors="replace")).hexdigest()[:24]


def _resolve(root: str, host: str, preference_key: str | None) -> tuple[str | None, str | None]:
    """``(login, token)`` to use for one lookup; no login means store nothing."""
    from omnigent.runner import github_resource

    preferred = None
    if preference_key and not github_resource._in_sandbox():
        preferred = config.github_account_preference(preference_key)
    if not preferred:
        return _login(host, None), None
    token = github_resource._gh_auth_token(root, preferred, host)
    return (_login(host, preferred), token) if token else (None, None)


def _path() -> Path:
    return _auth._cache_dir() / "gh-pr-memory.json"


def _moment(value: object, ahead: float) -> float:
    """A stored time, or ``0`` (not set) unless between the epoch and *ahead* from now."""
    if isinstance(value, (int, float)) and 0 <= value <= _now() + ahead:
        return value
    return 0.0


def _load(path: Path) -> Data | None:
    """The file's contents; ``None`` when it is not a regular file of this user."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        with os.fdopen(os.open(path, flags), "rb") as handle:
            info = os.fstat(handle.fileno())
            mine = not hasattr(os, "geteuid") or info.st_uid == os.geteuid()
            if not stat.S_ISREG(info.st_mode) or not mine:
                return None
            raw = handle.read()
    except FileNotFoundError:
        return {"entries": {}, "stops": {}}
    except OSError:
        return None
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError):
        data = None
    data = data if isinstance(data, dict) else {}
    for name in ("entries", "stops"):
        section = data.get(name)
        section = section if isinstance(section, dict) else {}
        data[name] = {k: v for k, v in section.items() if isinstance(v, dict)}
    return data


def _state(section: str, key: str) -> Data:
    data = _load(_path())
    return data[section].get(key, {}) if data else {}


@contextlib.contextmanager
def _update(deadline: float | None) -> Iterator[Data | None]:
    """Change and atomically replace the file; yields ``None`` without its lock."""
    path = _path()
    with _auth._locked(path, deadline) as locked:
        data = _load(path) if locked else None
        yield data
        if data is None:
            return
        for section in data.values():
            for key, item in list(section.items()):
                # A time ahead of now counts as not set, so as old.
                if _now() - _moment(item.get("at"), 0) > _KEEP_SECONDS:
                    del section[key]
        try:
            fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".gh-pr-", suffix=".json")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(data, handle, separators=(",", ":"))
                os.replace(tmp, path)
            except BaseException:
                with contextlib.suppress(OSError):
                    os.unlink(tmp)
                raise
        except OSError as exc:
            _logger.debug("gh PR memory: could not write %s: %s", path, exc)


def _item(data: Data, section: str, key: str) -> Data:
    item = data[section].setdefault(key, {})
    item["at"] = _now()
    return item


def _never_lockable(path: Path) -> bool:
    """Whether the lock beside *path* can never be had, as opposed to being held."""
    if _auth.fcntl is None:
        return True
    try:
        with open(path.with_suffix(".lock"), "a+b") as handle:  # closing unlocks
            _auth.fcntl.flock(handle.fileno(), _auth.fcntl.LOCK_EX | _auth.fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    except OSError:
        return True
    return False


def _claim(login: str, deadline: float | None) -> tuple[float | None, bool]:
    """``(stopped until, tester)``: ``None`` when this caller may ask GitHub."""

    def read(stop: Data) -> tuple[float, float]:
        until = _moment(stop.get("until"), _STOP_SECONDS[1])
        return until, max(until, _moment(stop.get("probe_until"), _PROBE_SECONDS))

    until, wait = read(_state("stops", login))
    if not until:
        return None, False
    if _now() < wait:
        return wait, False
    with _update(deadline) as data:
        if data is None:  # never claim the test without the lock
            if _never_lockable(_path()):  # nobody could ever test: ignore the stop
                return None, False
            return _now() + _PROBE_SECONDS, False
        stop = _item(data, "stops", login)
        until, wait = read(stop)
        if not until:
            return None, False
        if _now() < wait:
            return wait, False
        stop["probe_until"] = _now() + _PROBE_SECONDS
    return None, True


def _settle(login: str, look: _Look, tester: bool, deadline: float | None) -> float | None:
    """Record what a lookup says about the stop; returns its end after a refusal."""
    if not look.refused and not tester:
        return None
    with _update(deadline) as data:
        if data is None:
            return _now() + _STOP_SECONDS[0] if look.refused else None
        stop = _item(data, "stops", login)
        until = _moment(stop.get("until"), _STOP_SECONDS[1])
        if look.refused:
            delay = _moment(stop.get("delay"), 0)
            if not until:
                delay = _STOP_SECONDS[0]
            elif tester or _now() >= until:
                delay = max(min(delay * 2, _STOP_SECONDS[1]), _STOP_SECONDS[0])
            else:  # a call that was already in flight
                return until
            stop.update(until=_now() + delay, delay=delay, probe_until=0)
            return stop["until"]
        if look.answered:
            stop.update(until=0, delay=0, probe_until=0)
        elif look.asked:
            stop.update(until=_now() + _SILENT_SECONDS, probe_until=0)
        else:  # nothing was asked: leave the test to the next caller
            stop["probe_until"] = 0
    return None


def _clock(instant: float | None) -> str:
    return f"after {time.strftime('%H:%M', time.localtime(instant))}" if instant else "later"


def _warn(info: Data, text: str) -> None:
    info.setdefault("warnings", []).append(text)


def _reference(root: str, ref: PullRequestRef) -> tuple[str | None, str | None, str]:
    """``(login, token, entry key)`` for one pull request."""
    from omnigent.runner import github_resource

    login, token = _resolve(root, ref.host.lower(), github_resource._repo_argument(ref))
    return login, token, f"{login} {ref.host}/{ref.repository}#{ref.number}".lower()


def _fresh_title(entry: Data) -> Data | None:
    kept = _TITLE_SECONDS.get(str(entry.get("state")).upper(), _OPEN_TITLE_SECONDS)
    stored = _moment(entry.get("title_at"), 0)
    if isinstance(entry.get("title"), str) and _now() - stored < kept:
        return {"title": entry["title"]}
    return None


def _remember(
    key: str, look: _Look, data: Data | None, deadline: float | None, *, backoff: bool = False
) -> None:
    """Keep a title and end its backoff, or drop one this login may no longer see.

    :param backoff: Whether a failure makes this pull request's title wait.
    """
    if data is None and not (look.gone or backoff):
        return
    held = _state("entries", key)
    if (  # an open panel polls every 5 s: do not rewrite what was just written
        data is not None
        and not held.get("retry_at")
        and (held.get("title"), held.get("state")) == (data.get("title"), data.get("state"))
        and _now() - _moment(held.get("title_at"), 0) < 60
    ):
        return
    with _update(deadline) as state:
        if state is None:
            return
        entry = _item(state, "entries", key)
        if data is not None:
            entry.pop("fails", None)
            entry.pop("retry_at", None)
            if isinstance(data.get("title"), str):
                entry.update(title=data["title"], state=data.get("state"), title_at=_now())
            return
        if look.gone:
            for name in ("title", "state", "title_at"):
                entry.pop(name, None)
        if backoff:
            fails = int(_moment(entry.get("fails"), 0)) + 1
            delay = min(_FAIL_SECONDS[0] * 2 ** min(fails - 1, 16), _FAIL_SECONDS[1])
            entry.update(fails=fails, retry_at=_now() + delay)


def _ask(
    login: str | None, token: str | None, lookup: Lookup, deadline: float | None = None
) -> tuple[Data | None, _Look, float | None]:
    """Run *lookup* unless the login is stopped: ``(data, what gh said, stopped until)``."""
    until, tester = _claim(login, deadline) if login else (None, False)
    with _looking(refused=bool(until)) as look:
        data = None if until else lookup(token)
    if login and not until:
        until = _settle(login, look, tester, deadline)
    return data, look, until


def title(
    root: str,
    ref: PullRequestRef,
    lookup: Lookup,
    *,
    timed_out: Callable[[], bool],
    deadline: float,
) -> Data | None:
    """A ``{"title": ...}`` answer from memory, else from *lookup*.

    :param lookup: Runs ``gh pr view`` for ``title,state`` with the given token.
    :param timed_out: Whether the caller's deadline ended *lookup*; not a failure.
    :param deadline: A ``time.monotonic()`` instant capping every lock wait.
    """
    if not enabled():
        return lookup(None)
    login, token, key = _reference(root, ref)
    if login is None:
        return lookup(token)
    if hit := _fresh_title(_state("entries", key)):
        return hit
    stripe = zlib.crc32(key.encode()) % _LOCK_STRIPES
    with _auth._locked(_path().with_name(f"gh-pr-fetch-{stripe}"), deadline):
        entry = _state("entries", key)
        if hit := _fresh_title(entry):
            return hit
        old = {"title": entry["title"]} if isinstance(entry.get("title"), str) else None
        if _now() < _moment(entry.get("retry_at"), _FAIL_SECONDS[1]):
            return old
        data, look, _ = _ask(login, token, lookup, deadline)
        if look.refused or (data is None and timed_out()):
            return old
        _remember(key, look, data, deadline, backoff=data is None)
        return data if data is not None or look.gone else old


def view(root: str, ref: PullRequestRef, info: Data, lookup: Lookup) -> Data | None:
    """The full ``gh pr view`` answer of *lookup*, unless the login is stopped.

    :param info: The panel payload; a stop adds its warning and takes out
        ``authenticated``, which is then not known.
    """
    if not enabled():
        return lookup(None)
    login, token, key = _reference(root, ref)
    data, look, until = _ask(login, token, lookup)
    if login:
        _remember(key, look, data, None)
    if look.refused:
        info.pop("authenticated", None)
        _warn(info, f"{_USED_UP} Try again {_clock(until)}.")
    return data


def attach(root: str, ref: PullRequestRef, lookup: Lookup) -> Data | None:
    """Run *lookup*, unless the login is stopped; a success ends a title's backoff.

    :raises ValueError: While stopped, or when GitHub refuses with a rate limit.
    """
    if not enabled():
        return lookup(None)
    login, token, key = _reference(root, ref)
    data, look, until = _ask(login, token, lookup)
    if look.refused:
        raise ValueError(f"{_USED_UP} Try again {_clock(until)}.")
    if login:
        _remember(key, look, data, None)
    return data


def _workspace_host(root: str) -> str:
    """The host of the remote the branch pushes to (``github.com`` when unclear)."""
    from omnigent.runner import github_resource

    def git(*argv: str) -> str:
        code, out, _ = github_resource._git(list(argv), cwd=root)
        return out.strip() if code == 0 else ""

    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    remote = git("config", f"branch.{branch}.remote") if branch else ""
    url = git("remote", "get-url", remote if remote not in ("", ".") else "origin")
    match = re.match(r"^(?:([\w+]+)://(?:[^@/]+@)?|[\w.\-]+@)([\w.\-]+)[:/]", url)
    if not match:
        return "github.com"
    scheme, host = match.group(1), match.group(2).lower()
    # Over ssh the name may be an alias (``github.com-work``, ``ssh.github.com``);
    # one ``gh`` does not know counts as github.com, which is what ``gh`` will ask.
    if (scheme or "ssh").endswith("ssh") and not (
        host.endswith(".ghe.com")
        or host == os.environ.get("GH_HOST", "").lower()
        or host in _gh_hosts()
    ):
        return "github.com"
    # A name without a dot is an ssh alias.
    return host if "." in host else "github.com"


def _without_remote(root: str) -> Data | None:
    """The answer for a git workspace with no remote at all, which asks GitHub nothing."""
    from omnigent.runner import github_resource

    code, out, _ = github_resource._git(["remote"], cwd=root)
    if code != 0 or out.strip():
        return None
    head, name, _ = github_resource._git(["rev-parse", "--abbrev-ref", "HEAD"], cwd=root)
    if head != 0:
        return None
    return {
        "object": "session.github.info",
        "available": True,
        "branch": name.strip(),
        "base_ref": None,
        "repo": None,
        "pr": None,
        "gh_available": github_resource._gh_installed(),
        "no_remote": True,
    }


def branch(info_of: Callable[..., Data]) -> Callable[..., Data]:
    """Hold the workspace branch lookup to the stop, and say when it could not look.

    :param info_of: ``_workspace_github_info``; it takes the resolved ``token``.
    """

    @functools.wraps(info_of)
    def wrapped(root: str, *, gated: bool = True) -> Data:
        from omnigent.runner import github_resource

        if not gated:
            return info_of(root)
        if bare := _without_remote(root):
            return bare
        login = token = until = None
        tester = False
        if enabled():
            key = github_resource._workspace_key(root)
            login, token = _resolve(root, _workspace_host(root), key)
            until, tester = _claim(login, None) if login else (None, False)
        with _looking(refused=bool(until)) as look:
            info = info_of(root, token=token)
        if login and not until:
            until = _settle(login, look, tester, None)
        if not info.get("gh_available"):
            return info
        if look.refused:
            # Not known, so not "signed out"; the repository comes from the remote.
            for name in ("authenticated", "accounts", "selected_account"):
                info.pop(name, None)
            if not info.get("repo") and (name := github_resource._commit_lookup_repo(root)):
                info["repo"] = {"name_with_owner": name}
            if not info.get("repo"):
                # The panel reads a missing repository as a sign-in problem.
                info["available"] = False
            _warn(info, f"{_USED_UP} Try again {_clock(until)}.")
        elif look.view_failed and info.get("pr") is None:
            _warn(info, _NOT_ASKED)
        return info

    return wrapped
