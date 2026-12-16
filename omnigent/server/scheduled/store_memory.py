"""Task settings for stores without a database (test fakes), held on the store.

The settings live in the store object's own ``__dict__``, so they are freed with
it. A module dict keyed by ``id(store)`` let a new store that reused a freed
address read an earlier store's settings.
"""

from __future__ import annotations

from typing import Any


def memory_for(store: Any, name: str) -> dict[tuple[int, str], Any]:
    """The *name* settings held on *store*, keyed by workspace and task."""
    settings: dict[tuple[int, str], Any] = vars(store).setdefault(name, {})
    return settings
