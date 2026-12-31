"""The query that lists study activities is well formed with every filter.

It is put together from fragments, so a fragment that starts without white space
runs into the parameter before it, and the database refuses the whole query.
"""

import re
from unittest.mock import patch

import pytest

from clinical_mdr_api.domain_repositories.study_selections import (
    study_activity_base_repository as module,
)
from clinical_mdr_api.domain_repositories.study_selections.study_activity_group_repository import (
    StudySelectionActivityGroupRepository,
)
from clinical_mdr_api.domain_repositories.study_selections.study_activity_instance_repository import (
    StudySelectionActivityInstanceRepository,
)
from clinical_mdr_api.domain_repositories.study_selections.study_activity_repository import (
    StudySelectionActivityRepository,
)
from clinical_mdr_api.domain_repositories.study_selections.study_activity_subgroup_repository import (
    StudySelectionActivitySubGroupRepository,
)
from clinical_mdr_api.domain_repositories.study_selections.study_soa_group_repository import (
    StudySoAGroupRepository,
)

PROJECT_NAME = {"project_name": "Project ABC"}
PROJECT_NUMBER = {"project_number": "123"}
STUDIES = {"study_uids": ["Study_000001"], "study_value_version": "1"}


@pytest.mark.parametrize(
    "repository_type",
    [
        StudySelectionActivityRepository,
        StudySelectionActivityGroupRepository,
        StudySelectionActivitySubGroupRepository,
        StudySelectionActivityInstanceRepository,
        StudySoAGroupRepository,
    ],
)
@pytest.mark.parametrize(
    "filters",
    [
        {},
        STUDIES,
        PROJECT_NAME,
        PROJECT_NUMBER,
        {**STUDIES, **PROJECT_NAME, **PROJECT_NUMBER},
    ],
)
def test_the_query_names_exactly_the_parameters_it_is_given(repository_type, filters):
    with patch.object(module, "db") as database:
        database.cypher_query.return_value = ([], [])
        repository_type()._retrieves_all_data(**filters)
    query, parameters = database.cypher_query.call_args.args
    assert set(re.findall(r"\$(\w+)", query)) == parameters.keys()
