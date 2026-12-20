"""Delegated library projections use the caller's native study assignments."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from neomodel import db

from clinical_mdr_api.routers.clinical_programmes import clinical_programmes
from clinical_mdr_api.routers.projects import projects
from clinical_mdr_api.services.projects import project
from clinical_mdr_api.services.studies import study_visibility as visibility
from common.auth import dependencies
from common.auth.models import User
from common.exception_handlers import register_exception_handlers
from common.exceptions import NotFoundException
from consumer_api.v1 import db as consumer_db

COORDINATOR = {"Study.Read", "Study.Write", "Library.Read"}
ADMIN = COORDINATOR | {"Admin.Read", "Admin.Write", "Library.Write"}
CATALOGUE = {
    "step": ["P1", "STEP", "STEP", "STEP design", "CP1", "Programme one"],
    "other": ["P2", "OTHER", "Other", "Other design", "CP2", "Programme two"],
    "shared": ["P3", "SHARED", "Shared", "Another design", "CP1", "Programme one"],
}


@pytest.fixture
def library(monkeypatch):
    actor = User(
        sub="edc:synthetic",
        azp="synthetic-client",
        oid="synthetic",
        name="Synthetic coordinator",
        username="synthetic",
        email="synthetic@example.test",
        roles=COORDINATOR,
        tenant_id="tenant",
        purpose="interactive-domain-access",
        capabilities={"study:read", "study:write"},
        study_ids={"step"},
    )
    monkeypatch.setattr(visibility.settings, "delegated_claims_required", True)
    monkeypatch.setattr(visibility, "_request_user", lambda: actor)
    monkeypatch.setattr(project, "user", lambda: actor)
    monkeypatch.setattr(dependencies, "user", lambda: actor)
    monkeypatch.setattr(
        visibility,
        "_study_scopes",
        lambda uids: {
            uid: (True, "foreign" if uid == "foreign" else "tenant", "active")
            for uid in uids
        },
    )

    def rows(query, params=None, **_kwargs):
        assert "HOLDS_PROJECT" in query
        studies = (params or {}).get("study_uids")
        if studies is not None:
            assert "LATEST" in query and "HAS_PROJECT" in query and "HAS_FIELD" in query
            assert "$study_uids" in query and "foreign" not in studies
        return [
            row for uid, row in CATALOGUE.items() if studies is None or uid in studies
        ], []

    monkeypatch.setattr(db, "cypher_query", rows)
    app = FastAPI()
    register_exception_handlers(app, value_error=False)
    app.include_router(projects.router, prefix="/projects")
    app.include_router(clinical_programmes.router, prefix="/clinical-programmes")
    app.dependency_overrides[dependencies.validate_token] = lambda: None
    app.dependency_overrides[dependencies.dummy_user_auth] = lambda: None
    return TestClient(app), actor


@pytest.mark.parametrize(
    "path, own, other, name",
    [
        ("projects", "P1", "P2", "STEP"),
        ("clinical-programmes", "CP1", "CP2", "Programme one"),
    ],
)
def test_coordinator_sees_one_assignment_on_every_library_read(
    library, path, own, other, name
):
    client, _ = library
    listing = client.get(f"/{path}?total_count=true&page_size=0")
    assert listing.status_code == 200, listing.text
    assert listing.json()["total"] == 1
    assert [item["uid"] for item in listing.json()["items"]] == [own]
    assert client.get(f"/{path}/headers?field_name=name").json() == [name]
    assert client.get(f"/{path}/{own}").json()["name"] == name
    assert client.get(f"/{path}/{other}").status_code == 404
    assert client.get(f"/{path}/absent").status_code == 404
    export = client.get(f"/{path}", headers={"accept": "text/csv"})
    assert export.status_code == 200 and name in export.text
    assert export.headers["content-type"].startswith("text/csv")
    assert "Other" not in export.text and "Programme two" not in export.text


def test_one_programme_for_multiple_assignments_and_no_cache_after_revocation(library):
    client, actor = library
    actor.study_ids = {"step", "shared", "foreign"}
    project.assert_project_number_visible("SHARED")
    with pytest.raises(NotFoundException):
        project.assert_project_number_visible("OTHER")
    response = client.get("/projects?total_count=true&page_size=1").json()
    assert response["total"] == 2 and len(response["items"]) == 1
    assert client.get("/clinical-programmes?total_count=true").json()["total"] == 1
    assert client.get("/projects/P3").status_code == 200
    actor.study_ids = set()
    for path in ("projects", "clinical-programmes"):
        assert client.get(f"/{path}").json()["items"] == []
        assert client.get(f"/{path}/headers?field_name=name").json() == []
    assert client.get("/projects/P3").status_code == 404


def test_only_full_library_administration_or_provisioning_keeps_global_catalogue(
    library, monkeypatch
):
    client, actor = library
    actor.roles = COORDINATOR | {"Admin.Read"}
    assert client.get("/projects?total_count=true").json()["total"] == 1
    actor.roles = COORDINATOR | {"service"}
    assert client.get("/projects?total_count=true").json()["total"] == 1
    actor.roles = ADMIN
    assert client.get("/projects?total_count=true").json()["total"] == len(CATALOGUE)
    actor.subject_type = "service"
    actor.purpose = "workflow-orchestration"
    actor.roles = {"Library.Read", "service"}
    assert client.get("/projects?total_count=true").json()["total"] == len(CATALOGUE)
    monkeypatch.setattr(visibility, "_request_user", lambda: None)
    assert client.get("/projects").json()["items"] == []
    monkeypatch.setattr(visibility.settings, "delegated_claims_required", False)
    assert client.get("/projects?total_count=true").json()["total"] == len(CATALOGUE)


def test_library_read_alone_has_no_study_metadata(library):
    client, actor = library
    actor.roles = {"Library.Read"}
    assert client.get("/projects").json()["items"] == []
    assert client.get("/clinical-programmes/CP1").status_code == 404


@pytest.mark.skipif(not visibility.settings.oauth_enabled, reason="OAuth disabled")
def test_library_routes_still_require_sign_in():
    app = FastAPI()
    app.include_router(projects.router, prefix="/projects")
    app.include_router(clinical_programmes.router, prefix="/clinical-programmes")
    client = TestClient(app)
    for path in ("/projects", "/clinical-programmes"):
        for suffix in ("", "/headers?field_name=name", "/P1"):
            assert client.get(path + suffix).status_code == 401


def test_consumer_filters_before_pagination(library, monkeypatch):
    _, actor = library
    calls = []

    def query(statement, params=None):
        calls.append((statement, params))
        return []

    monkeypatch.setattr(consumer_db, "query", query)
    consumer_db.get_projects()
    statement, params = calls.pop()
    assert params["study_uids"] == ["step"]
    assert statement.index("$study_uids") < statement.index("LIMIT")
    actor.study_ids = set()
    assert consumer_db.get_projects() == []
    assert calls == []
