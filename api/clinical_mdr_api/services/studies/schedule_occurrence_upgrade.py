"""One-way compatibility for the former cross-original schedule ordinal collision."""

import re
from collections import Counter, defaultdict

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import (
    canonical_json,
    sha256_bytes,
)
from clinical_mdr_api.services.studies.working_schedule_links import primary_citation

VERSION = "cited-original-placement/1"
CARRIED = "SOURCE_CARRIED_WITHOUT_NATIVE_PLACEMENT"
PLANNER_FIELDS = {
    "reason",
    "nativePlan",
    "disposition",
    "projectedInto",
    "carriedInto",
    "representedBy",
    "emittedValueHashes",
}


def witness(row):
    if (
        row["kind"] != "STUDY_ACTIVITY_SCHEDULE"
        or row["sourceStatus"] != "observed"
        or not row.get("claimId")
        or row["unitId"] != "claim:" + row["claimId"]
        or not row.get("factId")
        or not row.get("revision")
    ):
        return None
    fields = row["fields"]
    mapping = row.get("mapping")
    c = primary_citation(row)
    ordinal = fields.get("scheduleId")
    if (
        not isinstance(mapping, dict)
        or not c
        or not isinstance(ordinal, str)
        or not re.fullmatch(r"sf-.+-\d{4,}", ordinal)
        or not all(
            isinstance(fields.get(key), str) and fields[key]
            for key in ("visitId", "activityId")
        )
        or not mapping.get("sourceHash")
        or mapping.get("nativeResource") != "StudyActivitySchedule"
        or mapping.get("unitId") != row["unitId"]
    ):
        return None
    scope = (c["documentContentHash"], c["documentVersionId"])
    occurrence = (*scope, c["sourceLocator"], fields["visitId"], fields["activityId"])
    stable = {k: v for k, v in row.items() if k != "warnings"}
    stable["mapping"] = {k: v for k, v in mapping.items() if k not in PLANNER_FIELDS}
    cause = mapping.get("reason")
    warnings = row["warnings"]
    before = (
        mapping.get("nativePlan") == "deferred"
        and mapping.get("disposition") == "carried"
        and cause
        in {
            code + ":schedule:" + ordinal
            for code in ("SAME_IDENTITY_CLAIMS_DIFFER", "SAME_IDENTITY_READING_HELD")
        }
        and cause in warnings
        and CARRIED in warnings
    )
    disposition = mapping.get("disposition")
    after = mapping.get("nativePlan") == "native-structural" and (
        (
            disposition == "carried"
            and bool(cause)
            and cause in warnings
            and CARRIED in warnings
        )
        or (
            disposition == "projected"
            and isinstance(mapping.get("projectedInto"), list)
            and bool(mapping["projectedInto"])
        )
        or (
            disposition == "represented"
            and isinstance(mapping.get("representedBy"), str)
            and bool(mapping["representedBy"])
        )
    )
    return {
        "ordinal": ordinal,
        "scope": scope,
        "occurrence": occurrence,
        "immutable": sha256_bytes(canonical_json(stable)),
        "before": before,
        "after": after,
        "warnings": set(warnings),
        "required": set(warnings) - {cause, CARRIED},
    }


class ScheduleUpgrade:
    def __init__(self, previous):
        self.previous = {}
        self.scopes = defaultdict(set)
        self.counts = Counter()
        for row in previous:
            proof = witness(row)
            if proof:
                self.previous[row["unitId"]] = proof
                self.scopes[proof["ordinal"]].add(proof["scope"])
                self.counts[proof["occurrence"]] += 1

    def permits(self, unit, successor):
        earlier = self.previous.get(unit)
        return bool(
            earlier
            and successor
            and earlier["before"]
            and successor["after"]
            and earlier["immutable"] == successor["immutable"]
            and len(self.scopes[earlier["ordinal"]]) > 1
            and self.counts[earlier["occurrence"]] == 1
            and earlier["required"] <= successor["warnings"]
        )
