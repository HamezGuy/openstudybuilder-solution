"""Plan legacy ODM updates without replacing native-only metadata."""

from dataclasses import dataclass

from .proposal_v2_capture_operations import complete_capture_relation


def preserve_vendor_relations(body, existing, managed_uids):
    """Only the importer's vendor attributes are replaceable by a replay."""
    for relation in (
        "vendor_attributes",
        "vendor_elements",
        "vendor_element_attributes",
    ):
        rows = [
            {"uid": row["uid"], "value": row.get("value")}
            for row in existing.get(relation) or []
            if relation != "vendor_attributes" or row["uid"] not in managed_uids
        ]
        body.setdefault(relation, []).extend(rows)


@dataclass(frozen=True)
class ReferencePlan:
    override: bool
    rows: list[dict]


def _index(rows):
    if not isinstance(rows, list):
        raise ValueError("OSB_ODM_REFERENCE_LIST_UNAVAILABLE")
    by_uid = {}
    for row in rows:
        uid = row.get("uid") if isinstance(row, dict) else None
        if not isinstance(uid, str) or not uid or uid in by_uid:
            raise ValueError("OSB_ODM_REFERENCE_IDENTITY_INVALID")
        by_uid[uid] = row
    return by_uid


def _yes_no(value):
    match str(value).strip().casefold():
        case "true" | "yes":
            return "Yes"
        case "false" | "no":
            return "No"
        case _:
            raise ValueError("OSB_ODM_REFERENCE_FLAG_INVALID")


def _reference_input(child_key, desired, native):
    # The legacy payload owns order and mandatory only. Native methods,
    # conditions, locks and annotations survive a whole-collection override.
    row = {
        k: v for k, v in native.items() if k not in {"uid", "name", "oid", "version"}
    }
    row.update(
        order_number=desired["order_number"], mandatory=_yes_no(desired["mandatory"])
    )
    if child_key == "forms":
        row["locked"] = _yes_no(row.get("locked", "No"))
        row.setdefault("collection_exception_condition_oid", None)
        if set(row) != {
            "order_number",
            "mandatory",
            "locked",
            "collection_exception_condition_oid",
        }:
            raise ValueError("OSB_ODM_FORM_REFERENCE_UNKNOWN_METADATA")
    else:
        vendor = row.get("vendor") if native else {"attributes": []}
        if (
            not isinstance(vendor, dict)
            or set(vendor) != {"attributes"}
            or not isinstance(vendor["attributes"], list)
            or not all(isinstance(attr, dict) for attr in vendor["attributes"])
        ):
            raise ValueError("OSB_ODM_VENDOR_REFERENCE_INVALID")
        row["vendor"] = {
            "attributes": [
                {
                    k: v
                    for k, v in attr.items()
                    if k
                    not in {"name", "data_type", "value_regex", "vendor_namespace_uid"}
                }
                for attr in vendor["attributes"]
            ]
        }
        family = {
            "items": "OdmItemGroupItemLink",
            "item_groups": "OdmFormItemGroupLink",
        }[child_key]
        row = complete_capture_relation(family, row)
    return {"uid": desired["uid"], **row}


def reference_plan(child_key, current, desired):
    """Append missing rows or issue one complete, validated replacement."""
    before = _index(current)
    after = _index(desired)
    replace = bool(before.keys() - after.keys()) or any(
        before[uid].get("order_number") != after[uid]["order_number"]
        or _yes_no(before[uid].get("mandatory")) != _yes_no(after[uid]["mandatory"])
        for uid in before.keys() & after.keys()
    )
    rows = [
        _reference_input(child_key, row, before.get(uid, {}))
        for uid, row in after.items()
        if replace or uid not in before
    ]
    return ReferencePlan(replace, rows)
