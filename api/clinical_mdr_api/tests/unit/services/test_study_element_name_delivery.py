"""Exact edit correlation through the native study element repository and wire DTO."""
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from pydantic import ValidationError

from clinical_mdr_api.domain_repositories.study_selections import study_element_repository as repo
from clinical_mdr_api.domain_repositories.models.study_audit_trail import Edit
from clinical_mdr_api.models.study_selections.study_selection import ElementNameDeliveryReceipt, StudySelectionElementInput
from common.exceptions import BusinessLogicException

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
