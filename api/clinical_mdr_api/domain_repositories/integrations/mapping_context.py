"""Content-addressed storage of the governed mapping contexts OSB has answered with."""

import json
from typing import Any

from neomodel import db

from clinical_mdr_api.services.integrations.canonical_json import (
    canonical_hash,
    canonical_json,
)


class MappingContextRepository:
    """Append-only: a context is stored once under the hash of its content."""

    def save_context(self, context_hash: str, content: dict[str, Any]) -> None:
        content_json = canonical_json(content)
        if canonical_hash(content) != context_hash:
            raise ValueError("OSB_MAPPING_CONTEXT_HASH_MISMATCH")
        existing = self.get_context(context_hash)
        if existing is not None:
            if canonical_json(existing) != content_json:
                raise ValueError("OSB_MAPPING_CONTEXT_HASH_CONTENT_CONFLICT")
            return
        query = """
            MERGE (context:OsbMappingContextSnapshot {context_hash: $context_hash})
            ON CREATE SET context.content_json = $content_json,
                          context.osb_openapi_hash = $osb_openapi_hash,
                          context.governed = $governed,
                          context.created_at = datetime()
            RETURN context.content_json
        """
        result, _ = db.cypher_query(
            query,
            {
                "context_hash": context_hash,
                "content_json": content_json,
                "osb_openapi_hash": content.get("osbOpenApiHash"),
                "governed": bool(content.get("governed")),
            },
        )
        if not result or result[0][0] != content_json:
            raise ValueError("OSB_MAPPING_CONTEXT_HASH_CONTENT_CONFLICT")

    @staticmethod
    def get_context(context_hash: str) -> dict[str, Any] | None:
        result, _ = db.cypher_query(
            """
            MATCH (context:OsbMappingContextSnapshot {context_hash: $context_hash})
            RETURN context.content_json
            LIMIT 1
            """,
            {"context_hash": context_hash},
        )
        return json.loads(result[0][0]) if result else None
