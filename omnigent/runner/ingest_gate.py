"""Cancel-safe ordered ingest gate for the runner.

Every message-ingest path takes a ticket from a per-conversation counter and
waits until ``now_serving`` reaches it, so turns start strictly in arrival
order. A waiter cancelled before its ticket is served (tunnel drop cancels
in-flight handlers) must not leave a hole: later tickets would wait forever.
Such a ticket is recorded as abandoned and skipped whenever ``now_serving``
advances.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, MutableMapping
from contextlib import asynccontextmanager


class IngestGateClosed(RuntimeError):
    """The session was torn down while this ticket was still waiting."""


class IngestCondition(asyncio.Condition):
    """A condition that also remembers abandoned (cancelled) tickets."""

    def __init__(self) -> None:
        super().__init__()
        self.abandoned: set[int] = set()


def _advance(
    now_serving: MutableMapping[str, int], key: str, cond: IngestCondition, seq: int
) -> None:
    nxt = seq + 1
    while nxt in cond.abandoned:
        cond.abandoned.discard(nxt)
        nxt += 1
    now_serving[key] = nxt


@asynccontextmanager
async def ordered_ingest(
    next_seq: MutableMapping[str, int],
    now_serving: MutableMapping[str, int],
    conds: MutableMapping[str, IngestCondition],
    key: str,
) -> AsyncIterator[None]:
    """Hold the ``key`` ingest turn for the body; strictly FIFO by ticket."""
    seq = next_seq.get(key, 0)
    next_seq[key] = seq + 1
    cond = conds.get(key)
    if cond is None:
        cond = IngestCondition()
        conds[key] = cond
    served = False
    try:
        async with cond:
            while True:
                if conds.get(key) is not cond:
                    # Teardown dropped this generation; never run beside the
                    # recreated session's tickets.
                    raise IngestGateClosed(key)
                if now_serving.get(key, 0) == seq:
                    break
                await cond.wait()
        served = True
        yield
    finally:
        # Teardown pops the per-key state; a generation that no longer owns the
        # key must not write back into a recreated session's counters.
        current = conds.get(key) is cond
        if current and not served and now_serving.get(key, 0) != seq:
            # Not at the head: leave a marker so the head skips this ticket.
            cond.abandoned.add(seq)
        else:
            async with cond:
                if current:
                    _advance(now_serving, key, cond, seq)
                cond.notify_all()


async def close_ingest_gate(cond: IngestCondition | None) -> None:
    """Wake waiters on a popped condition so they see the key is gone."""
    if cond is not None:
        async with cond:
            cond.notify_all()
