"""Shared error logging, tracing and serialization for the API applications."""

import functools
import re
from collections.abc import Mapping

from fastapi import FastAPI, Request, Response, status
from fastapi.encoders import jsonable_encoder
from fastapi.exception_handlers import (
    http_exception_handler as fastapi_http_exception_handler,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.routing import Match, compile_path

from common.exceptions import MDRApiBaseException
from common.logger import log_exception
from common.models.error import ErrorResponse
from common.telemetry.traceback_middleware import ExceptionTracebackMiddleware


async def _rejection(
    request: Request,
    exception: Exception,
    status_code: int,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    """Log the failure once, stamp its rejection id on the span, serialise it."""

    safe = await log_exception(request, exception)

    ExceptionTracebackMiddleware.add_traceback_attributes(
        exception, safe["rejectionId"]
    )

    return JSONResponse(
        status_code=status_code,
        content=jsonable_encoder(ErrorResponse(request, exception)),
        headers=headers,
    )


async def http_exception_handler(
    request: Request, exception: StarletteHTTPException
) -> JSONResponse:
    """Returns the HTTP error code carried by the exception.

    Registered on ``starlette.exceptions.HTTPException`` (not
    ``fastapi.HTTPException``) so it also catches exceptions raised inside
    FastAPI's request-body parsing machinery, which imports ``HTTPException``
    directly from Starlette (see ``fastapi/routing.py``). Registering on the
    parent class covers both types via MRO.
    """

    return await _rejection(
        request, exception, exception.status_code, exception.headers
    )


_HTTP_METHODS = ("DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT")


def allowed_methods(request: Request) -> set[str]:
    """The methods the OpenAPI schema documents for the request's path.

    Starlette answers a method mismatch from the first route whose path matches, and
    FastAPI registers one route per decorator, so its own 405 ``Allow`` header lists
    only that one route's methods (a path with a GET and a POST route advertised just
    one of them).

    The schema is the source because ``Allow`` must agree with it. Of the schema
    paths whose template matches, the one with the fewest parameters is used, as
    OpenAPI matches concrete paths before templated ones. Every route that matches
    cannot be used, since ``/studies/{study_uid}`` also matches ``/studies/headers``
    and would add methods the schema does not document for the literal path.

    A path missing from the schema falls back to every method some route serves,
    tried through ``BaseRoute.matches`` so included routers are covered.
    """
    path = request.scope["path"]
    root_path = request.scope.get("root_path", "")
    if root_path and path.startswith(root_path):
        path = path[len(root_path) :] or "/"

    matching = [
        (template.count("{"), operations)
        for template, operations in request.app.openapi().get("paths", {}).items()
        if _template_regex(template).match(path)
    ]
    if matching:
        # min() keeps the first of equals, so ties go to registration order.
        _, operations = min(matching, key=lambda item: item[0])
        return {method.upper() for method in operations} & set(_HTTP_METHODS)

    return {
        method
        for method in _HTTP_METHODS
        if any(
            route.matches({**request.scope, "method": method})[0] == Match.FULL
            for route in request.app.router.routes
        )
    }


@functools.cache
def _template_regex(template: str) -> re.Pattern[str]:
    return compile_path(template)[0]


def _with_allowed_methods(
    request: Request, exception: StarletteHTTPException
) -> StarletteHTTPException:
    """Correct the ``Allow`` header of a 405 to every method of the path."""

    if methods := allowed_methods(request):
        exception.headers = {
            **(exception.headers or {}),
            "Allow": ", ".join(sorted(methods)),
        }
    return exception


async def method_not_allowed_handler(
    request: Request, exception: StarletteHTTPException
) -> Response:
    """Returns 405 in the shared error body, for apps that claim HTTPException."""

    return await http_exception_handler(
        request, _with_allowed_methods(request, exception)
    )


async def default_method_not_allowed_handler(
    request: Request, exception: StarletteHTTPException
) -> Response:
    """Returns 405 in FastAPI's own body, for apps that do not claim HTTPException."""

    return await fastapi_http_exception_handler(
        request, _with_allowed_methods(request, exception)
    )


async def mdr_api_exception_handler(
    request: Request, exception: MDRApiBaseException
) -> JSONResponse:
    """Returns the HTTP error code carried by the exception."""

    return await _rejection(
        request, exception, exception.status_code, exception.headers
    )


async def validation_error_handler(
    request: Request, exception: ValidationError
) -> JSONResponse:
    """Returns `400 Bad Request` when Pydantic rejects a payload or parameter."""

    return await _rejection(request, exception, status.HTTP_400_BAD_REQUEST)


async def request_validation_error_handler(
    request: Request, exception: RequestValidationError
) -> JSONResponse:
    """Returns `400 Bad Request` when FastAPI rejects a body, query or path."""

    return await _rejection(request, exception, status.HTTP_400_BAD_REQUEST)


async def value_error_handler(request: Request, exception: ValueError) -> JSONResponse:
    """Returns `400 Bad Request` in case ValueError is raised."""

    return await _rejection(request, exception, status.HTTP_400_BAD_REQUEST)


def register_exception_handlers(
    app: FastAPI, *, http_exception: bool = True, value_error: bool = True
) -> None:
    """Register the shared handlers on `app`.

    Every application maps MDRApiBaseException, pydantic ValidationError and
    RequestValidationError, and names every method of the path in the Allow header
    of a 405. The main API registers all the handlers; the consumer API never
    turned ValueError into 400 and the extensions API never claimed HTTPException,
    so each keeps its flag off and its behaviour.
    """

    if http_exception:
        app.exception_handler(StarletteHTTPException)(http_exception_handler)
    app.exception_handler(status.HTTP_405_METHOD_NOT_ALLOWED)(
        method_not_allowed_handler
        if http_exception
        else default_method_not_allowed_handler
    )
    app.exception_handler(MDRApiBaseException)(mdr_api_exception_handler)
    app.exception_handler(ValidationError)(validation_error_handler)
    app.exception_handler(RequestValidationError)(request_validation_error_handler)
    if value_error:
        app.exception_handler(ValueError)(value_error_handler)
