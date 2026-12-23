"""One small worker pool for the native work of the package routes.

A piece of work runs in the pool for as long as its own budget allows (the
caller's credential and the route's time limit). When the budget is spent or
the caller goes away, the request ends at once and the work is told to stop.
"""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from threading import BoundedSemaphore, Event

from fastapi import HTTPException

# Slots remain occupied until real worker completion, including after an HTTP
# timeout. The synchronous driver has no supported cross-thread cancel API.
# A stalled native backend therefore exhausts this bounded pool, never an
# unbounded abandoned-work queue or the application's shared worker pool.
_workers = ThreadPoolExecutor(max_workers=4, thread_name_prefix="osb-native-work")
_slots = BoundedSemaphore(4)


async def _within_budget(future, budget, request):
    """Wait for the work until its budget is spent or the caller goes away."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + budget
    while True:
        remaining = deadline - loop.time()
        if remaining <= 0:
            raise TimeoutError
        done, _ = await asyncio.wait([future], timeout=min(0.05, remaining))
        if loop.time() >= deadline:
            raise TimeoutError
        if future in done:
            return future.result()
        disconnected = getattr(request, "is_disconnected", None)
        if callable(disconnected) and await disconnected():
            raise HTTPException(499, detail="OSB_NATIVE_WORK_CANCELLED")


async def run_bounded_native_work(work, value, request):
    """Run ``work.observe(value, cancellation)`` within ``work.request_budget()``."""
    budget = work.request_budget()
    # Non-blocking admission; the worker thread releases the slot when it ends.
    if not _slots.acquire(blocking=False):  # pylint: disable=consider-using-with
        raise HTTPException(503, detail="OSB_NATIVE_WORK_CAPACITY_UNAVAILABLE")
    cancellation, context = Event(), copy_context()

    def run():
        try:
            return context.run(work.observe, value, cancellation)
        finally:
            _slots.release()

    try:
        future = asyncio.get_running_loop().run_in_executor(_workers, run)
    except BaseException:
        _slots.release()
        raise
    # Retrieve an abandoned worker's eventual exception without awaiting it.
    future.add_done_callback(
        lambda done: None if done.cancelled() else done.exception()
    )
    try:
        return await _within_budget(future, budget, request)
    except TimeoutError as error:
        cancellation.set()
        raise HTTPException(408, detail="OSB_NATIVE_WORK_TIMEOUT") from error
    except BaseException:
        cancellation.set()
        raise
