"""The requests a changed sponsor term sends.

A term's name and algorithm are versioned independently, each with one new version,
one patch and one approval. test_patch_term_if_required.py covers which name changes
need a new version.
"""

import asyncio

from importers.utils.importer import BaseImporter


class RecordingApi:
    def __init__(self):
        self.calls = []

    def get_all_from_api(self, path):
        self.calls.append(("get", path))
        return {"algorithm": "previous"}

    async def new_version_to_api_async(self, path, session):
        self.calls.append(("version", path))
        return 201, {}

    async def patch_to_api_async(self, path, body, session):
        self.calls.append(("patch", path, body))
        return 200, {}

    async def approve_async(self, path, session):
        self.calls.append(("approve", path))
        return 201, {}


def patch_calls(existing, new):
    api = RecordingApi()
    importer = BaseImporter(api=api)
    asyncio.run(importer.patch_term_if_required(existing, new, session=None))
    return api.calls


def test_algorithm_update_does_not_reversion_an_unchanged_name():
    names = {
        "sponsor_preferred_name": "Device",
        "sponsor_preferred_name_sentence_case": "device",
    }
    existing = {"term_uid": "Device_1", **names}
    new = {**names, "algorithm": "previous"}
    attributes = "/ct/terms/Device_1/attributes"
    assert patch_calls(existing, new) == [("get", attributes)]

    calls = patch_calls(existing, {**new, "algorithm": "updated"})
    assert [call[:2] for call in calls] == [
        ("get", attributes),
        ("version", f"{attributes}/versions"),
        ("patch", attributes),
        ("approve", f"{attributes}/approvals"),
    ]
    assert calls[2][2]["algorithm"] == "updated"


def test_changed_name_gets_one_new_version_patch_and_approval():
    existing = {
        "term_uid": "CTTerm_000197",
        "sponsor_preferred_name": "Intervale Date Time",
        "sponsor_preferred_name_sentence_case": "intervale date time",
    }
    calls = patch_calls(
        existing,
        {
            "sponsor_preferred_name": "Interval Date Time",
            "sponsor_preferred_name_sentence_case": "interval date time",
        },
    )
    assert [call[0] for call in calls] == ["version", "patch", "approve"]
    assert calls[0][1] == "/ct/terms/CTTerm_000197/names/versions"
    assert calls[1][2]["sponsor_preferred_name"] == "Interval Date Time"
    assert calls[1][2]["sponsor_preferred_name_sentence_case"] == "interval date time"
