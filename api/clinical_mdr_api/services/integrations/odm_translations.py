"""Language-tagged native ODM text. Preserve original tags on the native record."""

from typing import Any


class TranslationError(ValueError):
    """A native caption has no unambiguous projection."""


def tagged_text(native: dict[str, Any], kind: str, locale: str = "en") -> str | None:
    rows = native.get("translated_texts", [])
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise TranslationError("Expected native translated text rows.")
    matches = []
    for row in rows:
        tag = row.get("language")
        text_type = row.get("text_type")
        if getattr(text_type, "value", text_type) != kind:
            continue
        if not isinstance(tag, str) or not tag.strip():
            raise TranslationError("A native text language is missing.")
        alias = {"eng": "en", "jpn": "ja"}.get(tag, tag)
        if alias == locale:
            text = row.get("text")
            if not isinstance(text, str) or (locale == "ja" and not text.strip()):
                raise TranslationError("A native caption is invalid.")
            matches.append(text)
    if len(matches) > 1:
        raise TranslationError("Native translated text is ambiguous.")
    return matches[0] if matches else None


def translated_slots(native, slots):
    japanese = {}
    for kind, slot in slots.items():
        text = tagged_text(native, kind, "ja")
        if text is not None:
            japanese[slot] = text
    return {"translations": {"ja": japanese}} if japanese else {}


def translated_choice(term):
    values = term.get("display_text_translations")
    if values is None:
        return {}
    if (
        not isinstance(values, dict)
        or len(values) != 1
        or not set(values) <= {"ja", "jpn"}
    ):
        raise TranslationError("Expected one language-tagged Japanese option caption.")
    label = next(iter(values.values()))
    code = term.get("submission_value")
    if (
        not isinstance(label, str)
        or not label.strip()
        or not isinstance(code, str)
        or not code.strip()
    ):
        raise TranslationError(
            "A translated option requires a label and a submission code."
        )
    return {"translations": {"ja": {"label": label}}}


CAPTURE_SLOTS = {
    "odm_forms": {"Description": "description"},
    "odm_item_groups": {
        "Description": "label",
        "osb:CompletionInstructions": "collectionInstruction",
    },
    "odm_items": {
        "Description": "label",
        "Question": "questionText",
        "osb:CompletionInstructions": "collectionInstruction",
    },
}
