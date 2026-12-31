"""No StudyAction is authored "unknown-user".

Some repositories stamp the author they were constructed with on every
StudyAction they write, and MetaRepository() without an author constructs them
with "unknown-user". Five services did exactly that, so every standard-version
selection made at governed study creation was audited under no identity
(OSBN-2). The services now pass the authenticated caller; the scan below keeps
any service, including one an upstream merge adds, from doing it again.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest
from starlette_context import request_cycle_context

from clinical_mdr_api.services.studies import (
    study_auxiliary_device,
    study_design_population,
    study_disease_milestone,
    study_standard_version_selection,
    study_visit,
)
from common.auth.dependencies import dummy_access_token_claims, dummy_auth_object

API_ROOT = Path(__file__).parents[4]
SERVICES = API_ROOT / "clinical_mdr_api/services"
CALLER = "service:accuratrial-control-worker"
READS = ("find", "get", "count", "exists", "study_exists", "check", "is_")


@pytest.fixture(name="caller")
def fixture_caller():
    """One authenticated request whose token subject is the worker."""
    with request_cycle_context(
        {"auth": dummy_auth_object(dummy_access_token_claims(user_id=CALLER))}
    ):
        yield CALLER


def test_standard_version_selections_are_authored_by_the_caller(caller):
    service = study_standard_version_selection.StudyStandardVersionService()
    assert service.repo.author_id == caller == service.author


def test_disease_milestones_are_authored_by_the_caller(caller, monkeypatch):
    monkeypatch.setattr(
        study_disease_milestone.StudyDiseaseMilestoneService,
        "_create_ctlist_map",
        lambda _self: None,
    )
    service = study_disease_milestone.StudyDiseaseMilestoneService()
    assert service.repo.author_id == caller


def test_design_populations_are_authored_by_the_caller(caller):
    service = study_design_population.StudyDesignPopulationService()
    assert service._repos.study_design_population_repository.author_id == caller


def test_auxiliary_devices_are_authored_by_the_caller(caller):
    assert study_auxiliary_device.StudyAuxiliaryDeviceService().repo.author_id == caller


def test_manual_visit_mode_changes_are_authored_by_the_caller(caller, monkeypatch):
    monkeypatch.setattr(
        study_visit.StudyVisitService,
        "check_if_study_exists",
        lambda _self, study_uid: None,
    )
    service = study_visit.StudyVisitService(study_uid="Study_000001", load_terms=False)
    assert service._repos.study_definition_repository.audit_info.author_id == caller


# --- the guard: derived from the code, so new repositories and services are covered ---


def _module_path(module: str) -> Path:
    return API_ROOT / (module.replace(".", "/") + ".py")


def _class(path: Path, name: str) -> ast.ClassDef:
    return next(
        node
        for node in ast.parse(path.read_text(encoding="utf-8")).body
        if isinstance(node, ast.ClassDef) and node.name == name
    )


def _stamps_constructor_author(path: Path, name: str) -> bool:
    """The repository class writes self.author_id outside its constructor."""
    return any(
        isinstance(node, ast.Attribute)
        and node.attr == "author_id"
        and isinstance(node.value, ast.Name)
        and node.value.id == "self"
        for method in _class(path, name).body
        if isinstance(method, ast.FunctionDef) and method.name != "__init__"
        for node in ast.walk(method)
    )


def stamping_properties() -> set[str]:
    """MetaRepository properties whose repository stamps the author it was built with."""
    tree = ast.parse((SERVICES / "_meta_repository.py").read_text(encoding="utf-8"))
    modules = {
        alias.asname or alias.name: node.module
        for node in tree.body
        if isinstance(node, ast.ImportFrom)
        for alias in node.names
    }
    return {
        function.name
        for function in ast.walk(tree)
        if isinstance(function, ast.FunctionDef)
        for call in ast.walk(function)
        if isinstance(call, ast.Call)
        and isinstance(call.func, ast.Attribute)
        and call.func.attr == "get_repository_instance"
        and call.args
        and isinstance(call.args[0], ast.Name)
        and any(
            isinstance(keyword.value, ast.Attribute)
            and keyword.value.attr == "_author_id"
            for keyword in call.keywords
        )
        and _stamps_constructor_author(
            _module_path(modules[call.args[0].id]), call.args[0].id
        )
    }


def study_definition_writes() -> set[str]:
    """Public study definition repository methods that stamp its constructor author."""
    base = "clinical_mdr_api.domain_repositories.study_definitions.study_definition_repository"
    methods = {
        method.name: method
        for path, name in (
            (_module_path(base), "StudyDefinitionRepository"),
            (_module_path(f"{base}_impl"), "StudyDefinitionRepositoryImpl"),
        )
        for method in _class(path, name).body
        if isinstance(method, ast.FunctionDef)
    }
    stamping = {
        name
        for name, method in methods.items()
        if any(
            isinstance(node, ast.Attribute)
            and node.attr == "author_id"
            and isinstance(node.value, ast.Attribute)
            and node.value.attr == "audit_info"
            for node in ast.walk(method)
        )
    }
    grown = True
    while grown:  # a method that calls a stamping method stamps too (save -> _save)
        callers = {
            name
            for name, method in methods.items()
            if name not in stamping
            and any(
                isinstance(call, ast.Call)
                and isinstance(call.func, ast.Attribute)
                and isinstance(call.func.value, ast.Name)
                and call.func.value.id == "self"
                and call.func.attr in stamping
                for call in ast.walk(method)
            )
        }
        stamping |= callers
        grown = bool(callers)
    return {name for name in stamping if not name.startswith("_")}


def _bare(node: ast.AST | None) -> bool:
    return (
        isinstance(node, ast.Call)
        and getattr(node.func, "id", None) == "MetaRepository"
        and not node.args
        and not node.keywords
    )


def _bare_holders(scope: ast.AST) -> set[str]:
    """Names in the scope that hold a MetaRepository() built without an author,
    directly or through an alias (repos = self._repos)."""
    holders: set[str] = set()
    assignments = [
        node
        for node in ast.walk(scope)
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None
    ]
    grown = True
    while grown:
        before = len(holders)
        for node in assignments:
            if _bare(node.value) or ast.unparse(node.value) in holders:
                holders |= {
                    ast.unparse(target)
                    for target in (
                        node.targets if isinstance(node, ast.Assign) else [node.target]
                    )
                }
        grown = len(holders) > before
    return holders


def unknown_user_writers(source: str, label: str) -> list[str]:
    """Places that hold or write through a repository which stamps the author it
    was built with, where the MetaRepository serving it was built without one."""
    properties, writes = stamping_properties(), study_definition_writes()
    tree = ast.parse(source)
    parents = {
        child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)
    }
    found = []
    for scope in tree.body:
        if not isinstance(scope, (ast.ClassDef, ast.FunctionDef)):
            continue
        holders = _bare_holders(scope)
        for node in ast.walk(scope):
            if not isinstance(node, ast.Attribute) or not (
                _bare(node.value) or ast.unparse(node.value) in holders
            ):
                continue
            parent = parents.get(node)
            used_for = parent.attr if isinstance(parent, ast.Attribute) else None
            if node.attr in properties and not (used_for or "").startswith(READS):
                found.append(
                    (node.lineno, f"{label}:{node.lineno} {scope.name} {node.attr}")
                )
            if node.attr == "study_definition_repository" and used_for in writes:
                found.append(
                    (
                        node.lineno,
                        f"{label}:{node.lineno} {scope.name} study_definition_repository.{used_for}",
                    )
                )
    return [text for _, text in sorted(found)]


def test_the_guard_knows_the_repositories_that_stamp_their_author():
    assert {
        "study_auxiliary_device_repository",
        "study_design_population_repository",
        "study_disease_milestone_repository",
        "study_standard_version_repository",
    } <= stamping_properties()
    assert {
        "save",
        "enable_manual_visit_mode",
        "disable_manual_visit_mode",
        "post_soa_preferences",
    } <= study_definition_writes()
    assert "find_by_uid" not in study_definition_writes()


def test_the_guard_finds_a_service_that_would_stamp_unknown_user():
    source = (
        "class Service:\n"
        "    def __init__(self):\n"
        "        self._repos = MetaRepository()\n"
        "        self.repo = self._repos.study_standard_version_repository\n"
        "    def toggle(self, uid):\n"
        "        repos = self._repos\n"
        "        repos.study_definition_repository.enable_manual_visit_mode(uid)\n"
        "    def read(self, uid):\n"
        "        return self._repos.study_design_population_repository.find_all_by_study(study_uid=uid)\n"
        "    def device(self):\n"
        "        return MetaRepository().study_auxiliary_device_repository\n"
        "class Authored:\n"
        "    def __init__(self):\n"
        "        self._repos = MetaRepository(user().id())\n"
        "        self.repo = self._repos.study_standard_version_repository\n"
        "        MetaRepository().study_definition_repository.get_manual_visit_mode('Study_1')\n"
    )
    assert unknown_user_writers(source, "sample") == [
        "sample:4 Service study_standard_version_repository",
        "sample:7 Service study_definition_repository.enable_manual_visit_mode",
        "sample:11 Service study_auxiliary_device_repository",
    ]


@pytest.mark.parametrize(
    "service",
    [
        "study_auxiliary_device",
        "study_design_population",
        "study_dictionary_selection",
        "study_disease_milestone",
        "study_standard_version_selection",
        "study_visit",
    ],
)
def test_the_guard_would_have_caught_each_service_as_it_was(service):
    """The constructors as upstream ships them (2.12.0, HEAD b4302bec; the
    dictionary selections are new in 2.13.0)."""
    path = SERVICES / "studies" / f"{service}.py"
    source = path.read_text(encoding="utf-8")
    upstream = source.replace(
        "self._repos = MetaRepository(self.author)", "self._repos = MetaRepository()"
    ).replace(
        "MetaRepository(self.author).study_auxiliary_device_repository",
        "MetaRepository().study_auxiliary_device_repository",
    )
    assert upstream != source
    assert unknown_user_writers(upstream, service) != []
    assert unknown_user_writers(source, service) == []


def test_no_service_writes_a_study_action_as_unknown_user():
    found = [
        writer
        for path in sorted(SERVICES.rglob("*.py"))
        for writer in unknown_user_writers(
            path.read_text(encoding="utf-8"), str(path.relative_to(API_ROOT))
        )
    ]
    assert found == []
