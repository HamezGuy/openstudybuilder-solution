"""Synthetic bilingual study with the production models and a fake native repository."""

from contextlib import nullcontext
from copy import deepcopy
from types import SimpleNamespace
from xml.dom import minidom

import pytest
from pydantic import ValidationError

from clinical_mdr_api.domain_repositories.preferences_registry import (
    PREFERENCE_DEFINITIONS,
)
from clinical_mdr_api.models.odms.item import OdmItemTermRelationshipInput
from clinical_mdr_api.models.preferences import (
    GlobalPreferencesPatchInput,
    UserPreferencesPatchInput,
)
from clinical_mdr_api.models.validators import (
    has_english_description,
    translated_text_uniqueness_check,
)
from clinical_mdr_api.services.integrations.candidate_set import OsbCandidateSetError
from clinical_mdr_api.services.integrations.edc_export import EdcExportError
from clinical_mdr_api.services.integrations.native_capture_projection import (
    capture_field_receipts,
)
from clinical_mdr_api.services.odms.xml_exporter import (
    OdmXmlExporterService,
    _choice_decode,
)
from clinical_mdr_api.services.odms.xml_importer import (
    OdmXmlImporterService,
    _choice_texts,
)
from clinical_mdr_api.services.preferences import PreferencesService
from clinical_mdr_api.tests.unit.services.test_edc_export_losslessness import _service
from clinical_mdr_api.tests.unit.services.test_native_capture_mapping import (
    NativePort,
    apply,
    fixture,
    source,
)
from common import exceptions


class Preferences:
    def get_global_preferences(self):
        return {
            definition.key: definition.default for definition in PREFERENCE_DEFINITIONS
        }

    def get_user_preferences(self, user_id):
        return {"language": "ja"} if user_id == "A" else {}


def test_account_language_metadata_and_legacy_defaults(monkeypatch):
    monkeypatch.setattr(
        "clinical_mdr_api.domain_repositories._utils.transactions.TransactionProxy",
        nullcontext,
    )
    service = object.__new__(PreferencesService)
    service.repo = Preferences()
    first = service.get_user_preferences("A")
    assert first.metadata["language"].allowed_values == ["en", "ja"]
    assert first.preferences["language"] == "ja"
    assert first.overrides["language"] == "en"
    assert service.get_user_preferences("B").preferences["language"] == "en"
    for model in (UserPreferencesPatchInput, GlobalPreferencesPatchInput):
        assert model(language="ja").language == "ja"
        assert "language" not in model().model_dump(exclude_unset=True)
        with pytest.raises(ValidationError):
            model(language="invalid")


def test_native_capture_reads_translations_back_from_odm_not_the_binding():
    items = fixture()
    for index, slots in [
        (0, {"description": "質問票"}),
        (1, {"label": "選択肢"}),
        (
            3,
            {
                "label": "回答",
                "questionText": "回答を選択",
                "collectionInstruction": "1つ選択",
            },
        ),
    ]:
        intent = items[index]["intent"]
        extra = source("t", intent["resourceFamily"], translations={"ja": slots})
        intent["source"]["values"] += extra["intent"]["source"]["values"]
    options = next(
        row
        for row in items[3]["intent"]["source"]["values"]
        if row["name"] == "options"
    )["value"]
    options[1]["translations"] = {"ja": {"label": "はい"}}
    result = apply(items, NativePort())
    choice = result["choice@1:primary"]
    assert choice["nativeValues"]["options"] == options
    assert choice["nativeValues"]["translations"]["ja"]["questionText"] == "回答を選択"
    for index in (0, 1, 3):
        intent = items[index]["intent"]
        _, blockers = capture_field_receipts(
            intent, result[intent["factId"] + "@1:primary"]
        )
        assert blockers == [{"code": "NATIVE_CAPTURE_LIBRARY_REVIEW_REQUIRED"}]
    choice["native"]["terms"][1]["display_text_translations"]["ja"] = "偽"
    with pytest.raises(OsbCandidateSetError):
        capture_field_receipts(items[3]["intent"], choice)


PRIORITY = {
    "uid": "SYNTHETIC_PRIORITY",
    "oid": "PRIORITY",
    "name": "Priority",
    "prompt": "Priority",
    "datatype": "text",
    "codelist": {"allows_multi_choice": False},
    "translated_texts": [
        {"language": "eng", "text_type": "Description", "text": "Priority level"},
        {"language": "jpn", "text_type": "Description", "text": "優先度の区分"},
        {"language": "ja", "text_type": "Question", "text": "優先度"},
        {
            "language": "en",
            "text_type": "osb:CompletionInstructions",
            "text": "Select one",
        },
        {
            "language": "ja",
            "text_type": "osb:CompletionInstructions",
            "text": "1つ選択してください",
        },
    ],
    "terms": [
        {
            "submission_value": "H",
            "display_text": "High",
            "display_text_translations": {"ja": "高"},
            "order": 1,
        },
        {
            "submission_value": "L",
            "display_text": "Low",
            "display_text_translations": {"jpn": "低"},
            "order": 2,
        },
    ],
}


def test_native_form_and_section_handoff_includes_translated_slots_and_unit():
    service = _service()
    form = {
        "uid": "F",
        "oid": "F",
        "name": "Form",
        "translated_texts": [
            {"text_type": "Description", "language": "en", "text": "Form"},
            {"text_type": "Description", "language": "ja", "text": "質問票"},
        ],
        "item_groups": [{"uid": "G", "order_number": 2}],
    }
    group = {
        "uid": "G",
        "oid": "G",
        "name": "Rating",
        "translated_texts": [
            {"text_type": "Description", "language": "en", "text": "Rating"},
            {"text_type": "Description", "language": "jpn", "text": "評価"},
            {
                "text_type": "osb:CompletionInstructions",
                "language": "ja",
                "text": "入力してください",
            },
        ],
        "items": [{"uid": "I", "order_number": 4, "mandatory": "No"}],
    }
    item = {**PRIORITY, "unit_definitions": [{"uid": "U", "name": "mg/dL"}]}
    service.form_service = SimpleNamespace(get_all_odms=lambda **_: [form])
    service.item_group_service = SimpleNamespace(
        get_by_uid=lambda *_args, **_kwargs: group
    )
    service.item_service = SimpleNamespace(get_by_uid=lambda *_args, **_kwargs: item)
    projected = service._forms({"F"})[0][0]
    assert projected["translations"]["ja"] == {"description": "質問票"}
    section = projected["sections"][0]
    assert section["order"] == 2
    assert section["translations"]["ja"] == {
        "description": "評価",
        "instructions": "入力してください",
    }
    field = projected["fields"][0]
    assert (
        field["unit"] == "mg/dL" and field["required"] is False and field["order"] == 4
    )
    assert field["options"][0]["translations"]["ja"]["label"] == "高"


def test_capture_description_is_the_label_when_there_is_no_separate_question():
    item = deepcopy(PRIORITY)
    item.pop("prompt")
    item["translated_texts"] = item["translated_texts"][:2]
    service = _service()
    field = service._field("F", "Rating", item, {}, 1)
    assert field["label"] == "Priority level"
    assert field["translations"]["ja"]["label"] == "優先度の区分"
    source = {
        "refKey": "F",
        "fields": [{"refKey": "PRIORITY", "label": "Reviewed label"}],
    }
    service.source_bundle_meta = {"formatVersion": "2.0"}
    assert service._restore_source_fields([field], source) == source["fields"]
    assert any(row["ref"].endswith("/translations") for row in service.census)


def test_editable_field_export_preserves_tags_and_exact_submission_codes():
    service = _service()
    field = service._field(
        "F_PRIORITY", "Rating", deepcopy(PRIORITY), {"mandatory": "Yes"}, 1
    )
    assert field["refKey"] == "PRIORITY"
    assert field["label"] == "Priority" and field["required"] is True
    assert field["translations"]["ja"] == {
        "label": "優先度",
        "description": "優先度の区分",
        "helpText": "1つ選択してください",
    }
    assert field["options"] == [
        {
            "value": "H",
            "label": "High",
            "order": 1,
            "translations": {"ja": {"label": "高"}},
        },
        {
            "value": "L",
            "label": "Low",
            "order": 2,
            "translations": {"ja": {"label": "低"}},
        },
    ]
    assert service._native_records[0]["record"] == PRIORITY
    amended = deepcopy(PRIORITY)
    amended["terms"][0]["display_text_translations"]["ja"] = "高い"
    assert (
        service._field("F_PRIORITY", "Rating", amended, {}, 1)["options"][0]["value"]
        == "H"
    )


@pytest.mark.parametrize("invalid", ["no-code", "duplicate", "no-tag", "duplicate-tag"])
def test_missing_or_ambiguous_text_never_becomes_an_option_code(invalid):
    item = deepcopy(PRIORITY)
    if invalid == "no-code":
        item["terms"][0].pop("submission_value")
    elif invalid == "duplicate":
        item["terms"][1]["submission_value"] = "H"
    elif invalid == "no-tag":
        item["translated_texts"][2].pop("language")
    else:
        item["translated_texts"].append(
            {"text_type": "Question", "language": "jpn", "text": "別の質問"}
        )
    with pytest.raises(EdcExportError):
        _service()._field("F_PRIORITY", "Rating", item, {}, 1)


def test_odm_xml_import_and_export_keep_english_and_japanese_choice_tags():
    doc = minidom.parseString(
        '<CodeListItem CodedValue="H"><Decode><TranslatedText xml:lang="jpn">高</TranslatedText><TranslatedText xml:lang="en">High</TranslatedText></Decode></CodeListItem>'
    )
    original, labels = _choice_texts(doc.documentElement)
    assert (original, labels) == ("High", {"jpn": "高"})
    term = OdmItemTermRelationshipInput(
        uid="H", display_text=original, display_text_translations=labels
    )
    exporter = object.__new__(OdmXmlExporterService)
    exporter.xml_document = minidom.parseString('<CodeListItem CodedValue="H"/>')
    exporter._generate_odm_xml(
        _choice_decode(term.model_dump(), "unused"),
        exporter.xml_document.documentElement,
    )
    assert _choice_texts(exporter.xml_document.documentElement) == (original, labels)
    with pytest.raises(ValidationError):
        OdmItemTermRelationshipInput(
            uid="H", display_text_translations={"ja": "高", "jpn": "低"}
        )


def test_odm_language_evidence_and_required_english_description():
    service = object.__new__(OdmXmlImporterService)

    def read(xml):
        return service._get_translated_text_post_input(
            minidom.parseString(xml).documentElement
        )

    pair = read(
        '<FormDef><Description><TranslatedText xml:lang="eng">Form</TranslatedText><TranslatedText xml:lang="jpn">質問票</TranslatedText></Description></FormDef>'
    )
    assert [row.language for row in has_english_description(pair)] == ["eng", "jpn"]
    with pytest.raises(exceptions.ValidationException):
        has_english_description(pair[1:])
    with pytest.raises(exceptions.ValidationException):
        translated_text_uniqueness_check(
            [*pair, pair[1].model_copy(update={"language": "ja"})]
        )
    with pytest.raises(exceptions.ValidationException):
        read(
            "<FormDef><Description><TranslatedText>未指定</TranslatedText></Description></FormDef>"
        )
