"""Bind a newly grounded quotation to the complete historical held row."""

import re

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import (
    canonical_json,
    sha256_bytes,
)

UNRESOLVED_WARNING = "SOURCE_QUOTATION_UNRESOLVED_REFERENCE"
PINS = {"documentVersionId", "documentContentHash", "sourceMapArtifactHash"}
RESOLVED_FIELDS = {
    "memberProof",
    "status",
    "matchBasis",
    "textSha256",
    "targetKind",
    "targetId",
    "semanticChunkId",
}
PROOF_KEYS = {
    "basis",
    "priorGrounding",
    "blockHash",
    "blockRange",
    "sourceSpanRef",
    "page",
}
MAX_SAFE_INTEGER = 2**53 - 1


def _hash(value):
    if isinstance(value, str) and re.fullmatch(r"(?:sha256:)?[a-f0-9]{64}", value):
        return value.removeprefix("sha256:")
    return None


def _text(value):
    return isinstance(value, str) and bool(value)


def _same_grounding_scope(prior, grounding):
    def stable_fields(record):
        return {k: v for k, v in record.items() if k not in RESOLVED_FIELDS}

    return (
        prior.get("status") == "unresolved_reference"
        and set(prior) <= PINS | {"status", "semanticChunkId"}
        and _text(prior.get("documentVersionId"))
        and _hash(prior.get("documentContentHash"))
        and _hash(prior.get("sourceMapArtifactHash"))
        and (
            "semanticChunkId" not in prior
            or prior["semanticChunkId"] == grounding.get("semanticChunkId")
        )
        and stable_fields(prior) == stable_fields(grounding)
    )


def _covers_quote(block_range, quote):
    if not isinstance(block_range, str):
        return False
    bounds = re.fullmatch(r"(0|[1-9][0-9]*)-([1-9][0-9]*)", block_range)
    if not bounds or any(
        len(n) > len(str(MAX_SAFE_INTEGER)) or int(n) > MAX_SAFE_INTEGER for n in bounds.groups()
    ):
        return False
    return int(bounds[2]) - int(bounds[1]) == len(quote.encode("utf-16-le")) // 2


def _matches_prior_citation(evidence, proof, prior):
    return isinstance(evidence, list) and any(
        isinstance(item, dict)
        and item.get("documentVersionId") == prior["documentVersionId"]
        and _hash(item.get("documentContentHash"))
        == _hash(prior["documentContentHash"])
        and item.get("sourceSpanRef") == proof["sourceSpanRef"]
        and type(item.get("page")) is int
        and item["page"] == proof["page"]
        and item.get("textRange") == proof["blockRange"]
        for item in evidence
    )


def prior_block_member_hash(row):
    if row.get("kind") != "sourceReview":
        return None
    fields = row.get("fields") or {}
    review = fields.get("sourceReview")
    grounding = review.get("grounding") if isinstance(review, dict) else None
    if not isinstance(grounding, dict) or "memberProof" not in grounding:
        return None
    proof = grounding["memberProof"]
    if not isinstance(proof, dict) or not isinstance(proof.get("priorGrounding"), dict):
        raise ValueError("invalid physical block member proof")
    prior = proof["priorGrounding"]
    quote = row.get("exactQuote")
    warnings = row.get("warnings")
    held = (
        row.get("sourceStatus") == "observed"
        and review.get("disposition") == "quarantined"
        and _text(fields.get("packageVersionId"))
        and review.get("packageVersionId") == fields["packageVersionId"]
        and "originalPassage" not in review
    )
    physical = (
        set(proof) == PROOF_KEYS
        and proof["basis"] == "cited-block-member/1"
        and _hash(proof["blockHash"])
        and type(proof["page"]) is int
        and 1 <= proof["page"] <= MAX_SAFE_INTEGER
        and _text(proof["sourceSpanRef"])
        and grounding.get("targetKind") == "span"
        and grounding.get("targetId") == proof["sourceSpanRef"]
        and _text(grounding.get("semanticChunkId"))
    )
    if not (
        held
        and physical
        and _same_grounding_scope(prior, grounding)
        and _matches_prior_citation(row.get("evidence"), proof, prior)
        and _text(quote)
        and quote == fields.get("sourceText")
        and grounding.get("status") == "exact"
        and grounding.get("matchBasis") == "verbatim"
        and grounding.get("textSha256") == sha256_bytes(quote)
        and _covers_quote(proof["blockRange"], quote)
        and isinstance(warnings, list)
        and "SOURCE_REVIEW_REQUIRED" in warnings
        and UNRESOLVED_WARNING not in warnings
    ):
        raise ValueError("invalid physical block member proof")
    return sha256_bytes(
        canonical_json(
            {
                **row,
                "exactQuote": None,
                "warnings": [*warnings, UNRESOLVED_WARNING],
                "fields": {**fields, "sourceReview": {**review, "grounding": prior}},
            }
        )
    )
