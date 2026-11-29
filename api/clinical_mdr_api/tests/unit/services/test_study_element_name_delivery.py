"""Exact edit correlation through the native study element repository and wire DTO."""
from datetime import UTC, datetime, timedelta
import inspect
import json
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
from pydantic import ValidationError

from clinical_mdr_api.domain_repositories.study_selections import study_element_repository as repo
from clinical_mdr_api.domain_repositories.models.study_audit_trail import Create, Delete, Edit
from clinical_mdr_api.models.study_selections.study_selection import ElementDtoCommand, ElementNameDeliveryReceipt, StudySelectionElementInput
from clinical_mdr_api.services.studies.study_element_selection import StudyElementSelectionService
from common.exceptions import BusinessLogicException, ForbiddenException, VersionConflictException

STUDY = "Study_000007"
ELEMENT = "StudyElement_000017"
INTENT = "d" * 64
BEFORE = datetime(2026, 11, 1, 0, 0, 0, 123456, tzinfo=UTC)
AFTER = BEFORE + timedelta(microseconds=1)


def test_graph_receipt_keeps_the_owner_edit_and_both_revisions():
    columns = ["intent", "study_uid", "element_uid", "before", "after", "before_revision", "revision", "author_id", "reason"]
    row = [INTENT, STUDY, ELEMENT, "Original label", "Revised label", BEFORE, AFTER, "fixture-operator", "Reviewed label"]
    # Neo4j driver rows only. Exercise the native repository, audit model, time conversion and response DTO.
    with patch.object(repo.db, "cypher_query", return_value=([row], columns)) as read:
        repository = repo.StudySelectionElementRepository()
        answer = repository.name_delivery_receipt(STUDY, ELEMENT, INTENT)
        assert ElementNameDeliveryReceipt(**answer).model_dump() == dict(zip(columns, row))
        query, scope = read.call_args.args
        assert scope == {"study": STUDY, "element": ELEMENT, "intent": INTENT}
        assert "[:AUDIT_TRAIL]->(edit:Edit" in query
        assert "[:BEFORE]->(previous:StudyElement" in query and "[:AFTER]->(next:StudyElement" in query
        assert Edit.deflate({"dto_delivery_intent": INTENT}, skip_empty=True)["dto_delivery_intent"] == INTENT
        read.return_value = ([], columns)
        assert repository.name_delivery_receipt(STUDY, ELEMENT, INTENT) is None
        read.return_value = ([row, row], columns)
        with pytest.raises(BusinessLogicException, match="ambiguous"):
            repository.name_delivery_receipt(STUDY, ELEMENT, INTENT)


@pytest.mark.parametrize("change", [{"short_name":"OTHER"}, {"name":""}, {"name":"x"*201},
                                    {"expected_start_date":None}, {"change_reason":"  "}, {"delivery_intent":"invalid"}])
def test_correlated_edit_scope_excludes_sibling_fields_and_missing_review(change):
    proposal = {"delivery_intent":INTENT, "expected_start_date":BEFORE, "name":"Revised label", "change_reason":"Approved draft"}
    with pytest.raises(ValidationError):
        StudySelectionElementInput(**{**proposal, **change})
    assert StudySelectionElementInput(**proposal).expected_start_date == BEFORE
    assert StudySelectionElementInput(short_name="Legacy").short_name == "Legacy"


def removal():
    digest = "sha256:" + "1" * 64
    pin = dict(
        binding_key="a" * 64,
        dto_id="Sponsor.Assessment",
        version="2.0.0",
        content_digest=digest,
        field_id="pain",
        path="/assessment/pain",
        definition_digest=digest,
        label="Reported pain",
    )
    return ElementDtoCommand(
        operation="remove",
        intent=INTENT,
        reason="Retire reviewed member",
        previous=pin,
        successor=None,
        previous_version=pin["version"],
        previous_digest=digest,
        successor_version="3.0.0",
        successor_digest="sha256:" + "2" * 64,
        element_uid=ELEMENT,
        expected_revision=BEFORE,
    )


@pytest.mark.parametrize(
    "obstacle", ["cell", "dosing", "unknown dosing", "stale", "different object", "different field"]
)
def test_structural_retirement_refuses_dependent_or_unverified_element_before_save(obstacle):
    command = removal()
    repository = Mock()
    repository.element_dto_receipt.return_value = None
    binding = dict(pin=command.previous.model_dump(), element_uid=ELEMENT, revision=BEFORE)
    if obstacle == "different field":
        binding["pin"]["path"] = "/another/path"
    elif obstacle == "different object":
        binding["element_uid"] = "StudyElement_000069"
    repository.current_dto_binding.return_value = binding
    aggregate = repository.find_by_study.return_value
    current = SimpleNamespace(
        name=command.previous.label,
        start_date=AFTER if obstacle == "stale" else BEFORE,
        study_compound_dosing_count={"dosing": 1, "unknown dosing": None}.get(obstacle, 0),
    )
    aggregate.get_specific_object_selection.return_value = current, 1
    repository.element_specific_has_connected_cell.return_value = obstacle == "cell"
    service = object.__new__(StudyElementSelectionService)
    service._repos = SimpleNamespace(study_element_repository=repository)
    service._lock_mutable_study = Mock()
    with pytest.raises(VersionConflictException):
        inspect.unwrap(service.apply_dto_structure)(service, STUDY, command)
    service._lock_mutable_study.assert_called_once_with(STUDY)
    aggregate.remove_element_selection.assert_not_called()
    repository.save.assert_not_called()


@pytest.mark.parametrize("action", [Create, Edit, Delete])
def test_structural_audit_properties_survive_graph_deflation(action):
    cmd = removal()
    properties = dict(
        dto_delivery_intent=INTENT,
        dto_element_command=cmd.model_dump_json(exclude={"reason"}),
        dto_successor_key="e" * 64,
        change_reason="Reviewed",
        author_id="assigned operator",
    )
    assert action.deflate(properties, skip_empty=True).items() >= properties.items()


def test_retirement_receipt_uses_native_delete_and_survives_an_empty_current_selection():
    cmd = removal()
    wire = cmd.model_dump(mode="json", exclude={"reason"})
    row = dict(
        study_uid=STUDY,
        intent=INTENT,
        element_uid=ELEMENT,
        operation="remove",
        before="Reported pain",
        after=None,
        before_revision=BEFORE,
        revision=AFTER,
        author_id="assigned operator",
        reason=cmd.reason,
        command=json.dumps(wire),
        current_name=None,
        current_revision=None,
    )
    with patch.object(
        repo.db, "cypher_query", return_value=([list(row.values())], list(row))
    ) as query:
        result = repo.StudySelectionElementRepository().element_dto_receipt(STUDY, INTENT)
    assert result == {**row, "command": wire}
    statement, params = query.call_args.args
    assert params == {"study": STUDY, "intent": INTENT}
    assert "(a:StudyAction {dto_delivery_intent: $intent})-[:AFTER]->(v:StudyElement)" in statement
    assert "WHEN a:Delete THEN null" in statement and "OPTIONAL MATCH (s)-[:LATEST]" in statement


def test_bridged_mapping_requires_delegation_and_rechecks_the_older_pin_in_the_locked_graph():
    original = removal()
    older = original.previous.model_copy(
        update={"version": "1.0.0", "content_digest": "sha256:" + "4" * 64}
    )
    command = ElementDtoCommand.model_validate({**original.model_dump(), "bound_previous": older})
    service = object.__new__(StudyElementSelectionService)
    service._lock_mutable_study = Mock()
    repository = Mock()
    service._repos = SimpleNamespace(study_element_repository=repository)
    with pytest.raises(ForbiddenException):
        inspect.unwrap(service.apply_dto_structure)(service, STUDY, command)
    service._lock_mutable_study.assert_not_called()
    repository.element_dto_receipt.return_value = None
    # A concurrent native action replaced the mapping even though its old field label remains unchanged.
    repository.current_dto_binding.return_value = dict(
        pin=original.previous.model_dump(), element_uid=ELEMENT, revision=BEFORE
    )
    with pytest.raises(VersionConflictException):
        inspect.unwrap(service.apply_dto_structure)(service, STUDY, command, verified_ancestry=True)
    service._lock_mutable_study.assert_called_once_with(STUDY)
    repository.save.assert_not_called()
    for substituted in (
        {"field_id": "another"},
        {"path": "/other"},
        {"definition_digest": "sha256:" + "9" * 64},
        {"binding_key": "b" * 64},
        {"dto_id": "Other"},
    ):
        with pytest.raises(ValidationError):
            ElementDtoCommand.model_validate(
                {**command.model_dump(), "bound_previous": {**older.model_dump(), **substituted}}
            )
