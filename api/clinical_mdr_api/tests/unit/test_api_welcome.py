"""The clinical MDR and consumer APIs render the same public welcome page."""

from pathlib import Path

import pytest
from fastapi import Request
from fastapi.templating import Jinja2Templates


@pytest.mark.parametrize("prefix", ["", "/consumer"])
@pytest.mark.parametrize(
    ("query", "lang"),
    [
        (b"", "en"),
        (b"ui=ja", "ja"),
        (b"ui=en", "en"),
        (b"ui=en&ui=ja", "en"),
        (b"ui=ja&ui=ja", "en"),
        (b"ui=unknown", "en"),
    ],
)
def test_welcome_language_and_destinations(prefix: str, query: bytes, lang: str):
    templates = Jinja2Templates(directory=Path(__file__).parents[3] / "templates")
    request = Request(
        {
            "type": "http",
            "headers": [(b"accept-language", b"ja-JP")],
            "query_string": query + b"&study=synthetic-id",
        }
    )
    response = templates.TemplateResponse(
        request,
        "pages/api-welcome.html",
        {
            "data": {
                "app_name": "Demo <API>",
                "version": "1.2.3",
                "root_path": prefix,
            }
        },
    )
    html = response.body.decode()
    assert f'<html lang="{lang}">' in html
    assert "Demo &lt;API&gt;" in html
    assert "1.2.3" in html
    assert "synthetic-id" not in html
    assert "no-referrer" in html
    for path in ("docs", "redoc", "system/healthcheck", "system/information"):
        assert f'href="{prefix}/{path}"' in html
    if lang == "ja":
        assert 'href="?ui=en">English' in html
        assert html.count("API ドキュメント") == 2
        assert html.count("英語") == 2
        assert "稼働状況を確認" in html
        assert "システム情報を表示" in html
        assert "View Health Check" not in html
    else:
        assert 'href="?ui=ja">日本語' in html
        assert "View Health Check" in html
        assert "View Information" in html
        assert "稼働状況を確認" not in html
