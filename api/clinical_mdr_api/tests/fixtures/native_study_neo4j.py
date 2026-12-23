"""One native study on an explicitly owned, empty Community graph."""

import os
from uuid import uuid4

import pytest
from neomodel import db


@pytest.fixture()
def native_study_uid():
    """Seed one study and give its uid; the graph is empty before and after."""
    dsn = os.environ.get("OSB_NATIVE_STUDY_FIXTURE_DSN", "")
    container = os.environ.get("OSB_NATIVE_STUDY_FIXTURE_CONTAINER", "")
    if not dsn or not container.startswith("codex-osb-native-community-"):
        pytest.fail("Explicit collector-owned disposable Neo4j fixture required")
    assert "@127.0.0.1:" in dsn and dsn.endswith("/neo4j")
    db.set_connection(url=dsn)
    assert db.cypher_query("MATCH (n) RETURN count(n)")[0] == [
        [0]
    ], "Fixture graph must be empty"
    params = {"fixture": str(uuid4()), "uid": "Study_synthetic"}
    db.cypher_query(
        """
        CREATE (:StudyRoot {fixture: $fixture, uid: $uid})
          -[:LATEST]->(:StudyValue {fixture: $fixture})
        """,
        params,
    )
    try:
        yield params["uid"]
    finally:
        # Delete only this fixture's nodes after verifying membership.
        assert db.cypher_query(
            "MATCH (n) WHERE n.fixture IS NULL OR n.fixture <> $fixture RETURN count(n)",
            params,
        )[0] == [[0]]
        db.cypher_query("MATCH (n {fixture: $fixture}) DETACH DELETE n", params)
        assert db.cypher_query("MATCH (n) RETURN count(n)")[0] == [[0]]
