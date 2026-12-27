"""Read the wording that a study's CRF forms carry in languages other than English.

ODM forms, item groups and items are library records, so no study selection lists
them. The elements of a study are those that capture bound to it, those reachable
from its activity instances, and everything on the forms and item groups among them.
"""

from collections import defaultdict
from collections.abc import Callable, Iterable
from typing import Any

from clinical_mdr_api.domain_repositories.odms.form_repository import FormRepository
from clinical_mdr_api.domain_repositories.odms.item_group_repository import (
    ItemGroupRepository,
)
from clinical_mdr_api.domain_repositories.odms.item_repository import ItemRepository
from clinical_mdr_api.services.integrations.canonical_json import canonical_json
from clinical_mdr_api.services.integrations.native_capture_mapping import (
    NativeCapturePort,
)
from clinical_mdr_api.services.integrations.study_authority import (
    study_odm_element_uids,
)

ENGLISH = ("en", "eng")
SHARED_FIELDS = (
    "oid",
    "name",
    "version",
    "status",
    "start_date",
    "author_id",
    "author_username",
    "translated_texts",
)
TERM_FIELDS = (
    "submission_value",
    "display_text",
    "name",
    "display_text_translations",
)


class StudyFormWordingService:
    """One record for each form, item group and item that carries such wording.

    An element without it is left out, so removing the last translation reads as a
    deletion. The latest value counts, also while it is a draft.
    """

    def __init__(
        self,
        *,
        uid_readers: Iterable[Callable[[str], dict[str, list[str]]]] | None = None,
        repositories: dict[str, Any] | None = None,
    ):
        self._uid_readers = uid_readers or (
            NativeCapturePort().bound_odm_element_uids,
            study_odm_element_uids,
        )
        self._repositories = repositories or {
            "odm_forms": FormRepository(),
            "odm_item_groups": ItemGroupRepository(),
            "odm_items": ItemRepository(),
        }

    def get_wording(self, study_uid: str) -> list[dict[str, Any]]:
        uids: dict[str, set[str]] = defaultdict(set)
        for read_uids in self._uid_readers:
            for family, found in read_uids(study_uid).items():
                uids[family].update(found)

        forms_of_group: dict[str, set[str]] = defaultdict(set)
        groups_of_item: dict[str, set[str]] = defaultdict(set)
        forms_of_item: dict[str, set[str]] = defaultdict(set)
        records = []
        for form in self._latest("odm_forms", uids["odm_forms"], "item_groups"):
            records.append(_record(study_uid, "form", form))
            for group in form["item_groups"]:
                forms_of_group[group["uid"]].add(form["oid"])
        for group in self._latest(
            "odm_item_groups", uids["odm_item_groups"] | set(forms_of_group), "items"
        ):
            forms = forms_of_group[group["uid"]]
            records.append(_record(study_uid, "item_group", group, forms=forms))
            for item in group["items"]:
                groups_of_item[item["uid"]].add(group["oid"])
                forms_of_item[item["uid"]].update(forms)
        for item in self._latest(
            "odm_items", uids["odm_items"] | set(groups_of_item), "prompt", "terms"
        ):
            records.append(
                _record(
                    study_uid,
                    "item",
                    item,
                    groups=groups_of_item[item["uid"]],
                    forms=forms_of_item[item["uid"]],
                )
            )
        return [record for record in records if _has_other_language(record)]

    def _latest(
        self, family: str, uids: set[str], *fields: str
    ) -> list[dict[str, Any]]:
        # Without a UID the repository would read its whole library.
        if not uids:
            return []
        rows, _ = self._repositories[family].find_all_minimal(
            select_fields=[*SHARED_FIELDS, *fields], uids=sorted(uids)
        )
        return rows


def _record(study_uid, kind, row, *, groups=(), forms=()) -> dict[str, Any]:
    """The database returns linked rows in no fixed order, so every list is sorted."""
    return {
        "study_uid": study_uid,
        "uid": row["uid"],
        "kind": kind,
        "oid": row["oid"],
        "name": row["name"],
        "prompt": row.get("prompt"),
        "version": row["version"],
        "status": row["status"],
        "start_date": row["start_date"] and row["start_date"].isoformat(),
        "author_id": row["author_id"],
        "author_username": row["author_username"],
        "translated_texts": sorted(
            (
                {key: text[key] for key in ("text_type", "language", "text")}
                for text in row["translated_texts"]
            ),
            key=canonical_json,
        ),
        "terms": [
            {key: term[key] for key in TERM_FIELDS}
            for term in sorted(row.get("terms") or [], key=_term_order)
        ],
        "item_group_oids": sorted(oid for oid in groups if oid),
        "form_oids": sorted(oid for oid in forms if oid),
    }


def _term_order(term: dict[str, Any]) -> tuple[bool, int, str, str]:
    order = term["order"]
    return (
        order is None,
        order or 0,
        term["submission_value"] or "",
        canonical_json(term),
    )


def _has_other_language(record: dict[str, Any]) -> bool:
    wording = [(text["language"], text["text"]) for text in record["translated_texts"]]
    for term in record["terms"]:
        wording.extend((term["display_text_translations"] or {}).items())
    return any(
        language and language.lower() not in ENGLISH and text and text.strip()
        for language, text in wording
    )
