"""Tests for the cancel-safe ordered ingest gate."""

from __future__ import annotations

import asyncio

import pytest

from omnigent.runner.ingest_gate import (
    IngestCondition,
    IngestGateClosed,
    close_ingest_gate,
    ordered_ingest,
)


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
    assert not g.conds["c1"].abandoned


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
    assert not g.conds["c1"].abandoned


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
    assert not g.conds["c1"].abandoned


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
    assert not g.conds["c1"].abandoned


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


@pytest.mark.asyncio
async def test_woken_then_cancelled_waiter_is_skipped() -> None:
    """B is woken by A's release but cancelled before it runs; C still gets through."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    await _settle()
    c = asyncio.create_task(g.run("C"))
    await _settle()
    release_a.set()
    await asyncio.sleep(0)
    b.cancel()
    await asyncio.gather(a, b, return_exceptions=True)
    await asyncio.wait_for(c, timeout=1.0)
    assert g.order[0] == "A"
    assert g.order[-1] == "C"
    assert not g.conds["c1"].abandoned


@pytest.mark.asyncio
async def test_consecutive_abandoned_tickets_are_all_skipped() -> None:
    """Cancel B, C, D while A holds; E gets through and the abandoned set drains."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    waiters = []
    for name in "BCDE":
        waiters.append(asyncio.create_task(g.run(name)))
        await _settle()
    for w in waiters[:3]:
        w.cancel()
    await asyncio.gather(*waiters[:3], return_exceptions=True)
    release_a.set()
    await asyncio.wait_for(asyncio.gather(a, waiters[3]), timeout=1.0)
    assert g.order == ["A", "E"]
    assert not g.conds["c1"].abandoned


@pytest.mark.asyncio
@pytest.mark.parametrize("cancel_a", [False, True])
async def test_teardown_does_not_poison_recreated_session(cancel_a: bool) -> None:
    """State popped at teardown is not written back when the old holder exits."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    g.next_seq.pop("c1", None)
    g.now_serving.pop("c1", None)
    g.conds.pop("c1", None)
    if cancel_a:
        a.cancel()
    else:
        release_a.set()
    await asyncio.gather(a, return_exceptions=True)
    await asyncio.wait_for(g.run("fresh"), timeout=1.0)
    assert g.order == ["A", "fresh"]


def _tear_down(g: _Gate) -> IngestCondition:
    """Pop the per-key state like session teardown and return the old condition."""
    g.next_seq.pop("c1", None)
    g.now_serving.pop("c1", None)
    return g.conds.pop("c1")


@pytest.mark.asyncio
async def test_teardown_wakes_waiter_which_raises_closed() -> None:
    """A waiter on the old condition raises instead of sleeping forever."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    await _settle()
    old = _tear_down(g)
    await close_ingest_gate(old)
    with pytest.raises(IngestGateClosed):
        await asyncio.wait_for(b, timeout=1.0)
    release_a.set()
    await a
    await asyncio.wait_for(g.run("fresh"), timeout=1.0)
    assert g.order == ["A", "fresh"]
    assert g.now_serving == {"c1": 1}
    assert g.next_seq == {"c1": 1}
    assert not g.conds["c1"].abandoned


@pytest.mark.asyncio
async def test_closed_waiter_never_runs_beside_new_generation() -> None:
    """Even once the new generation reaches seq 1, the old waiter must not run."""
    g = _Gate()
    release_a = asyncio.Event()
    a = asyncio.create_task(g.run("A", release_a))
    await _settle()
    b = asyncio.create_task(g.run("B"))
    await _settle()
    old = _tear_down(g)
    # New generation takes ticket 0 and finishes, so now_serving is 1 (B's seq).
    await asyncio.wait_for(g.run("fresh0"), timeout=1.0)
    assert g.now_serving == {"c1": 1}
    new_hold = asyncio.Event()
    fresh1 = asyncio.create_task(g.run("fresh1", new_hold))
    await _settle()
    await close_ingest_gate(old)
    with pytest.raises(IngestGateClosed):
        await asyncio.wait_for(b, timeout=1.0)
    new_hold.set()
    release_a.set()
    await asyncio.gather(a, fresh1)
    assert g.order == ["A", "fresh0", "fresh1"]
    assert g.now_serving == {"c1": 2}
