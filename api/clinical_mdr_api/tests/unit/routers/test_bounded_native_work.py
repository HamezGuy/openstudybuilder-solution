"""The worker pool of the package routes: slots, time limit and cancellation."""

import asyncio
import threading

import pytest
from fastapi import HTTPException

from clinical_mdr_api.routers.integrations.bounded_native_work import (
    run_bounded_native_work,
)


class StalledWork:
    """Native work that ends only when the test releases it."""

    def __init__(self, budget):
        self.budget = budget
        self.cancellation = None
        self.entered = threading.Event()
        self.release = threading.Event()
        self.finished = threading.Event()

    def request_budget(self):
        return self.budget

    def observe(self, value, cancellation):
        self.cancellation = cancellation
        self.entered.set()
        try:
            assert self.release.wait(5), "The test must release pending native work"
            return value
        finally:
            self.finished.set()

    async def settle(self):
        self.release.set()
        assert await asyncio.to_thread(self.finished.wait, 2)
        # The slot is free once the worker itself has returned.
        await asyncio.sleep(0.05)


class PresentRequest:
    async def is_disconnected(self):
        return False


class DisconnectedRequest:
    async def is_disconnected(self):
        return True


def test_timed_out_work_keeps_its_slot_until_it_really_ends():
    async def run():
        stalled = [StalledWork(0.2) for _ in range(4)]
        try:
            results = await asyncio.wait_for(
                asyncio.gather(
                    *(
                        run_bounded_native_work(work, None, PresentRequest())
                        for work in stalled
                    ),
                    return_exceptions=True,
                ),
                3,
            )
            assert [(error.status_code, error.detail) for error in results] == [
                (408, "OSB_NATIVE_WORK_TIMEOUT")
            ] * 4
            assert all(work.cancellation.is_set() for work in stalled)
            with pytest.raises(HTTPException) as refused:
                await run_bounded_native_work(StalledWork(1), None, PresentRequest())
            assert (refused.value.status_code, refused.value.detail) == (
                503,
                "OSB_NATIVE_WORK_CAPACITY_UNAVAILABLE",
            )
        finally:
            for work in stalled:
                await work.settle()
        recovered = StalledWork(1)
        recovered.release.set()
        assert (
            await run_bounded_native_work(recovered, "value", PresentRequest())
            == "value"
        )

    asyncio.run(run())


def test_a_cancelled_or_disconnected_request_tells_the_work_to_stop():
    async def run():
        cancelled = StalledWork(5)
        task = asyncio.create_task(
            run_bounded_native_work(cancelled, None, PresentRequest())
        )
        assert await asyncio.to_thread(cancelled.entered.wait, 1)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert cancelled.cancellation.is_set()
        await cancelled.settle()

        disconnected = StalledWork(5)
        with pytest.raises(HTTPException) as gone:
            await run_bounded_native_work(disconnected, None, DisconnectedRequest())
        assert (gone.value.status_code, gone.value.detail) == (
            499,
            "OSB_NATIVE_WORK_CANCELLED",
        )
        assert disconnected.cancellation.is_set()
        await disconnected.settle()

    asyncio.run(run())
