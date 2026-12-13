"""Tests for the cancel-safe ordered ingest gate."""

from __future__ import annotations

import asyncio

import pytest

from omnigent.runner.ingest_gate import IngestCondition, ordered_ingest


class _Gate:
    """Per-test ingest state plus a recorder of served order."""

    def __init__(self) -> None:
        self.next_seq: dict[str, int] = {}
        self.now_serving: dict[str, int] = {}
        self.conds: dict[str, IngestCondition] = {}
        self.order: list[str] = []

    async def run(self, name: str, hold: asyncio.Event | None = None) -> None:
        """Take a ticket, record the name once served, optionally hold the turn."""
        async with ordered_ingest(self.next_seq, self.now_serving, self.conds, "c1"):
            self.order.append(name)
            if hold is not None:
                await hold.wait()


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_unfinished_waiter_cancelled_does_not_block_later_ticket() -> None:
    """A holds its turn, B waits and is cancelled, then C still gets through."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    await _settle()
    b.cancel()
    await asyncio.gather(b, return_exceptions=True)
    c = asyncio.create_task(g.run("C"))
    await _settle()
    assert g.order == ["A"]
    release_a.set()
    await asyncio.wait_for(asyncio.gather(a, c), timeout=1.0)
    assert g.order == ["A", "C"]


@pytest.mark.asyncio
async def test_cancel_served_and_waiting_tickets_then_next_gets_through() -> None:
    """Cancelling A (served) and B (waiting) still lets C through."""
    g = _Gate()
    a = asyncio.create_task(g.run("A", asyncio.Event()))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    await _settle()
    c = asyncio.create_task(g.run("C"))
    await _settle()
    b.cancel()
    a.cancel()
    await asyncio.gather(a, b, return_exceptions=True)
    await asyncio.wait_for(c, timeout=1.0)
    assert g.order == ["A", "C"]


@pytest.mark.asyncio
async def test_cancelled_head_waiter_hands_off_to_next_in_line() -> None:
    """A middle ticket cancelled while it is the one being served is skipped."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    c = asyncio.create_task(g.run("C"))
    await _settle()
    release_a.set()
    b.cancel()
    await asyncio.gather(a, b, return_exceptions=True)
    await asyncio.wait_for(c, timeout=1.0)
    assert g.order[0] == "A"
    assert g.order[-1] == "C"


@pytest.mark.asyncio
async def test_uncancelled_tickets_run_strictly_in_order() -> None:
    """A, B, C with no cancellation are served in arrival order."""
    g = _Gate()
    release_a = asyncio.Event()
    tasks = []
    for name in "ABC":
        tasks.append(asyncio.create_task(g.run(name, release_a if name == "A" else None)))
        await _settle()
    assert g.order == ["A"]
    release_a.set()
    await asyncio.wait_for(asyncio.gather(*tasks), timeout=1.0)
    assert g.order == ["A", "B", "C"]


@pytest.mark.asyncio
async def test_body_exception_still_advances() -> None:
    """A raising body releases its turn like the old finally did."""
    g = _Gate()

    async def boom() -> None:
        async with ordered_ingest(g.next_seq, g.now_serving, g.conds, "c1"):
            raise RuntimeError("x")

    with pytest.raises(RuntimeError):
        await boom()
    await asyncio.wait_for(g.run("B"), timeout=1.0)
    assert g.order == ["B"]
