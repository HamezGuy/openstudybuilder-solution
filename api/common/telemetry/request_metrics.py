import contextlib
import json
import logging
import threading
import time
from collections.abc import Mapping
from functools import wraps

import opencensus.trace
from neomodel.sync_.database import Database as NeomodelDatabase
from pydantic import BaseModel, Field, PrivateAttr
from starlette.datastructures import MutableHeaders
from starlette.responses import Response
from starlette.types import Message
from starlette_context import context

from common.telemetry import trace_block

log = logging.getLogger(__name__)

REQUEST_METRICS_HEADER_NAME = "X-Metrics"


class RequestMetrics(BaseModel):
    """Per-request metrics, shared with the request's worker threads"""

    cypher_count: int = Field(
        0, alias="cypher.count", description="Number of Cypher queries executed"
    )
    cypher_times: float = Field(
        0,
        alias="cypher.times",
        description="Cumulative walltime (in seconds) of Cypher queries",
    )
    cypher_slowest_time: float = Field(
        0,
        alias="cypher.slowest.time",
        description="Walltime (in seconds) of the slowest Cypher query",
    )

    _lock: threading.Lock = PrivateAttr(default_factory=threading.Lock)

    def record_cypher_query(self, duration: float) -> None:
        """Adds an executed Cypher query to the metrics, safely from any thread"""

        with self._lock:
            self.cypher_count += 1
            self.cypher_times += duration

            # find the slowest query of the request
            self.cypher_slowest_time = max(self.cypher_slowest_time, duration)


def init_request_metrics():
    """Initialize request metrics object in request context"""

    if context.exists():
        context["request_metrics"] = RequestMetrics()  # type: ignore[call-arg]


def include_request_metrics(span: opencensus.trace.Span):
    """Adds request metrics to tracing Span"""

    if metrics := get_request_metrics():
        for key, val in metrics.model_dump(by_alias=True, exclude_none=True).items():
            span.add_attribute(key, val)


def get_request_metrics() -> RequestMetrics | None:
    """Gets request metrics object from request context"""

    if context.exists():
        return context.get("request_metrics")

    return None


def add_request_metrics_header(
    response: Response | Message,
    expose_header: bool = False,
) -> None:
    """Adds custom response header with request metrics"""

    metrics = get_request_metrics().model_dump(
        by_alias=True, include={"cypher_count", "cypher_times", "cypher_slowest_time"}
    )
    metrics = {
        k: (round(v, 4) if isinstance(v, float) else v) for k, v in metrics.items()
    }
    value = json.dumps(metrics)

    if isinstance(response, Response):
        headers = response.headers
    else:
        headers = MutableHeaders(scope=response)

    headers.append(REQUEST_METRICS_HEADER_NAME, value)
    if expose_header:
        headers.setdefault("Access-Control-Expose-Headers", REQUEST_METRICS_HEADER_NAME)


@contextlib.contextmanager
def cypher_tracing(query: str, params: Mapping):
    """cypher query tracing and metrics to Opencensus"""
    metrics = get_request_metrics()
    start_time = time.perf_counter()

    try:
        with trace_block("neomodel.query") as span:
            yield span

    finally:
        # update cypher query metrics of the request, failed queries included
        if metrics:
            metrics.record_cypher_query(time.perf_counter() - start_time)


def patch_neomodel_database():
    """Monkey-patch neomodel db singleton to trace Cypher queries"""

    def wrap(func):
        @wraps(func)
        def _run_cypher_query(
            self,
            session,
            query,
            params,
            handle_unique,
            retry_on_session_expire,
            resolve_objects,
        ):
            with cypher_tracing(query, params) as span:
                results, meta = func(
                    self,
                    session=session,
                    query=query,
                    params=params,
                    handle_unique=handle_unique,
                    retry_on_session_expire=retry_on_session_expire,
                    resolve_objects=resolve_objects,
                )
                span.add_attribute("cypher.num_results", len(results) if results else 0)
                return results, meta

        return _run_cypher_query

    log.info("Patching neomodel.sync_.database.Database")

    NeomodelDatabase._run_cypher_query = wrap(NeomodelDatabase._run_cypher_query)  # type: ignore[method-assign]
