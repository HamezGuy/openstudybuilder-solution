import datetime
import json
import re
from collections.abc import Callable, Sequence
from copy import copy, deepcopy
from types import NoneType, UnionType
from typing import (
    Annotated,
    Any,
    Self,
    cast,
    get_args,
    get_origin,
)

import nh3
from annotated_types import MinLen
from pydantic import (
    BaseModel as PydanticBaseModel,
    ConfigDict,
    Field,
    ValidationInfo,
    create_model,
    field_validator,
)
from pydantic.fields import FieldInfo, PydanticUndefined
from starlette.responses import Response

from clinical_mdr_api.domains.concepts.unit_definitions.unit_definition import (
    UnitDefinitionAR,
)
from clinical_mdr_api.domains.user_info import UserInfoService
from common.config import settings
from common.utils import get_field_type, get_sub_fields

ALLOWED_HTML_TAGS = {
    "abbr",  # abbreviation
    "acronym",  # acronym
    "b",  # bold
    "blockquote",  # block quote
    "br",  # line break
    "code",  # code-styled text
    "em",  # emphasis
    "i",  # italic
    "li",  # list item
    "ol",  # ordered list
    "p",  # paragraph
    "strong",  # strong emphasis
    "sub",  # subscript
    "sup",  # superscript
    "u",  # underline
    "ul",  # unordered list
}

ALLOWED_HTML_ATTRIBUTES: dict[Any, Any] = {}

EXCLUDE_PROPERTY_ATTRIBUTES_FROM_SCHEMA = {
    "remove_from_wildcard",
    "table_schema",
    "source",
    "exclude_from_model_validate",
    "is_json",
    "preserve_literal_brackets",
}


def duration_unit_subsets() -> tuple[str, ...]:
    """Unit subsets a stored duration is read back from, in search order.

    Months and years can be valid native duration units while belonging to
    Time Unit/Age Unit instead of the narrower visit-oriented Study Time set.
    """
    return tuple(
        dict.fromkeys((settings.study_time_unit_subset, "Time Unit", "Age Unit"))
    )


def from_duration_object_to_value_and_unit(
    duration: str,
    find_all_study_time_units: Callable[..., tuple[list[UnitDefinitionAR], int]],
):
    duration_code = duration[-1].lower()
    # cut off the first 'P' and last unit letter
    duration_value = int(duration[1:-1])

    # Months and years can be valid native duration units while belonging to
    # Time Unit/Age Unit instead of the narrower visit-oriented Study Time set.
    # Match the complete name. The writer stores the unit name's first letter,
    # so "M" is ambiguous; it always reads as months and never turns into minutes.
    candidates = {
        "y": (("year", "years"),),
        "m": (("month", "months"),),
        "w": (("week", "weeks"),),
        "d": (("day", "days"),),
        "h": (("hour", "hours"),),
        "s": (("second", "seconds"),),
    }.get(duration_code, ())
    subsets = duration_unit_subsets()
    for names in candidates:
        preferred = names[1] if duration_value > 1 else names[0]
        for subset in subsets:
            units, _ = find_all_study_time_units(subset=subset)
            matches = [unit for unit in units if unit.name.strip().lower() in names]
            # The sort runs here, inside the iteration that binds preferred.
            matches.sort(
                key=lambda unit: (
                    unit.name.strip().lower()
                    != preferred,  # pylint: disable=cell-var-from-loop
                    str(unit.uid),
                )
            )
            if matches:
                return duration_value, matches[0]
    return duration_value, None


def get_latest_on_datetime_str():
    return f"LATEST on {datetime.datetime.now(datetime.UTC).isoformat()}"


def _json_schema_extra(schema: dict[str, Any], _: type) -> None:
    """Exclude some custom internal attributes of Fields (properties) from the schema definitions"""
    for prop in schema.get("properties", {}).values():
        for attr in EXCLUDE_PROPERTY_ATTRIBUTES_FROM_SCHEMA:
            prop.pop(attr, None)


class BaseModel(PydanticBaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_schema_extra=_json_schema_extra,
    )

    @classmethod
    def model_validate(cls, obj):
        """
        We override this method to allow flattening on nested models.

        It is now possible to declare a source property on a Field()
        call to specify the location where this method should get a
        field's value from.
        """

        def _extract_part_from_node(node_to_extract, path, extract_from_relationship):
            """
            Traverse specified path in the node_to_extract.
            The possible paths for the traversal are stored in the node _relations dictionary.
            """
            if extract_from_relationship:
                path += "_relationship"
            if not hasattr(node_to_extract, "_relations"):
                return None
            if path not in node_to_extract._relations:
                # it means that the field is Optional and None was set to be a default value
                if field.default is None:
                    return None
                raise RuntimeError(
                    f"{path} is not present in node relations (did you forget to fetch it?)"
                )
            if node_to_extract._relations[path] == []:
                return None

            return node_to_extract._relations[path]

        def _get_value_from_source_field(model_field, db_node, db_field):
            value = getattr(db_node, db_field)

            # In case of author_username model field, we need to lookup the User node using the `source` field value as `User.user_id`
            if model_field == "author_username":
                value = UserInfoService.get_author_username_from_id(value)

            return value

        ret: list[Any] = []
        for name, field in cls.model_fields.items():
            jse = field.json_schema_extra or {}
            source: str | None = jse.get("source", None)  # type: ignore[assignment]
            if jse.get("exclude_from_model_validate"):
                continue
            if not source:
                if issubclass(get_field_type(field.annotation), BaseModel):
                    # get out of recursion
                    if get_field_type(field.annotation) is cls:
                        continue
                    # added copy to not override properties in main obj
                    value = get_field_type(field.annotation).model_validate(copy(obj))
                    # if some value of nested model is initialized then set the whole nested object
                    if isinstance(value, list):
                        if value:
                            setattr(obj, name, value)
                        else:
                            setattr(obj, name, [])
                    elif any(value.dict().values()):
                        setattr(obj, name, value)
                    # if all values of nested model are None set the whole object to None
                    else:
                        setattr(obj, name, None)
                # Quick fix to provide default None value to fields that allow it
                # Not the best place to do this...
                elif field.default == PydanticUndefined and not hasattr(obj, name):
                    setattr(obj, name, None)
                continue
            if isinstance(source, dict):
                source = source["path"]
            if "." in source or "|" in source:
                orig_source = source
                # split by . that implicates property on node or | that indicates property on the relationship
                parts = re.split(r"[.|]", source)
                source = parts[-1]
                last_traversal = parts[-2]
                node = obj
                parts = parts[:-1]
                for _, part in enumerate(parts):
                    extract_from_relationship = False
                    if part == last_traversal and "|" in orig_source:
                        extract_from_relationship = True
                    # if node is a list of nodes we want to extract property/relationship
                    # from all nodes in list of nodes
                    if isinstance(node, list):
                        return_node = []
                        for item in node:
                            extracted = _extract_part_from_node(
                                node_to_extract=item,
                                path=part,
                                extract_from_relationship=extract_from_relationship,
                            )
                            return_node.extend(extracted)
                        node = return_node
                    else:
                        node = _extract_part_from_node(
                            node_to_extract=node,
                            path=part,
                            extract_from_relationship=extract_from_relationship,
                        )
                    if node is None:
                        break
            else:
                node = obj
            if node is not None:
                # if node is a list we want to
                # extract property from each element of list and return list of property values
                if isinstance(node, list):
                    value = [
                        _get_value_from_source_field(name, n, source) for n in node
                    ]
                else:
                    value = _get_value_from_source_field(name, node, source)

            else:
                value = None
            # if obtained value is a list and field type is not List
            # it means that we are building some list[BaseModel] but its fields are not of list type

            if isinstance(value, list) and not get_sub_fields(field):
                # if ret array is not instantiated
                # it means that the first property out of the whole list [BaseModel] is being instantiated
                if not ret:
                    for val in value:
                        temp_obj = copy(obj)
                        setattr(temp_obj, name, val)
                        ret.append(temp_obj)
                # if ret exists it means that some properties out of whole list [BaseModel] are already instantiated
                else:
                    for val, item in zip(value, ret):
                        setattr(item, name, val)
            else:
                setattr(obj, name, value)
        # Nothing to return and the value returned by the query
        # is an empty list => return an empty list
        if not ret and isinstance(value, list) and not value:
            return []
        # Returning single BaseModel
        if not ret and (
            not isinstance(value, list) or (isinstance(value, list) and value)
        ):
            return super().model_validate(obj)
        # if ret exists it means that the list of BaseModels is being returned
        objs_to_return = []
        for item in ret:
            objs_to_return.append(super().model_validate(item))
        return objs_to_return


class InputModel(BaseModel):

    @field_validator("*", mode="before")
    @classmethod
    def _string_validator(cls, value: Any, validation_info: ValidationInfo):
        """
        Field validator sanitizes HTML, strips prefix-tailing whitespace, and conditionally returns `None` for empty strings.

        Empty strings replaced to `None` for fields that:
        - Are annotated with `str` and `None`.
        - Have `min_length` constraint set.

        This validator is applied to all fields (`*`) in "before" mode, to process the value before other validations.

        Args:
            value (Any): The value of the field being validated.
            validation_info (ValidationInfo): Information about the field being validated, including its name and metadata.

        Returns:
            Any: sanitized value, or `None` if the value is an empty string, and the field meets the specified conditions.
        """

        field_info = (
            cls.model_fields.get(validation_info.field_name)
            if validation_info.field_name
            else None
        )

        # Clear HTML
        if (
            field_info
            and field_info.json_schema_extra
            and field_info.json_schema_extra.get("format", "").lower() == "html"
        ):
            sanitizer = (
                sanitize_template_html
                if field_info.json_schema_extra.get("preserve_literal_brackets")
                else sanitize_html
            )
            if isinstance(value, str):
                value = sanitizer(value)

            elif isinstance(value, list):
                value = [sanitizer(v) if isinstance(v, str) else v for v in value]

        # Strip whitespace from strings, items of lists and values of dicts, unless
        # the field opts out (e.g. an opaque blob that must be stored verbatim).
        preserve_whitespace = bool(
            field_info
            and field_info.json_schema_extra
            and field_info.json_schema_extra.get("preserve_whitespace")
        )
        if not preserve_whitespace:
            value = strip_whitespace(value)

        # Empty strings to none
        if (
            field_info
            and isinstance(field_info.annotation, UnionType)
            and NoneType in field_info.annotation.__args__
            and any(isinstance(i, MinLen) for i in getattr(field_info, "metadata", []))
            and value == ""
        ):
            value = None

        return value


class PostInputModel(InputModel): ...


class PatchInputModel(InputModel): ...


class BatchInputModel(InputModel): ...


class EditInputModel(BaseModel):
    change_description: Annotated[str, Field(min_length=1)]


class CustomPage[T](BaseModel):
    """
    A generic class used as a return type for paginated queries.

    Attributes:
        items (Sequence[T]): The items returned by the query.
        total (int): The total number of items that match the query.
        page (int): The number of the current page.
        size (int): The maximum number of items per page.
    """

    items: Annotated[Sequence[T], Field()]
    total: Annotated[int, Field(ge=-1)]
    page: Annotated[int, Field(ge=0)]
    size: Annotated[int, Field(ge=0)]

    @classmethod
    def create(cls, items: Sequence[T], total: int, page: int, size: int) -> Self:
        return cls(total=total, items=items, page=page, size=size)


class GenericFilteringReturn[T](BaseModel):
    """
    A generic class used as a return type for filtered queries.

    Attributes:
        items (list[T]): The items returned by the query.
        total (int): The total number of items that match the query.
    """

    items: Annotated[list[T], Field()]
    total: Annotated[int, Field(ge=-1)]

    @classmethod
    def create(cls, items: list[T], total: int) -> Self:
        return cls(items=items, total=total)


EmptyGenericFilteringResult: GenericFilteringReturn = GenericFilteringReturn(
    items=[], total=0
)


class PrettyJSONResponse(Response):
    media_type = "application/json"

    def render(self, content: Any) -> bytes:
        return json.dumps(
            content,
            ensure_ascii=False,
            allow_nan=False,
            indent=4,
            separators=(", ", ": "),
        ).encode("utf-8")


def strip_whitespace(value: Any) -> Any:
    """Calls str.strip() to strip whitespace off str value or recursively on items of list, set, tuple or values of dict"""

    if isinstance(value, str):
        return value.strip()

    if isinstance(value, list | set | tuple):
        return [strip_whitespace(elm) for elm in value]

    if isinstance(value, dict):
        return {k: strip_whitespace(v) for k, v in value.items()}

    return value


def sanitize_html(string: str, *, allow_tables: bool = False) -> str:
    """Remove malicious HTML tags and attributes from a string."""
    return nh3.clean(
        string,
        tags=ALLOWED_HTML_TAGS
        | (
            {"table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td"}
            if allow_tables
            else set()
        ),
        attributes=(
            {"th": {"scope", "colspan", "rowspan"}, "td": {"colspan", "rowspan"}}
            if allow_tables
            else ALLOWED_HTML_ATTRIBUTES
        ),
    ).strip()


def sanitize_template_html(string: str) -> str:
    """Keep explicit numeric bracket literals distinct from raw template DSL.

    nh3 normally decodes bracket entities before the template parser sees them.
    Protect only explicit decimal/hex bracket entities, sanitize with the same
    HTML policy, then restore canonical entities. Double-encoded entity text
    stays text. Marker prefixes cannot occur in either the original input or
    its ordinary sanitized form, including text joined across removed tags.
    """
    bracket = re.compile(r"&#(?:0*9[13]|[xX]0*5[bBdD]);")
    if not bracket.search(string):
        return sanitize_html(string)
    ordinary = sanitize_html(string)
    prefix = "__OSB_LITERAL_BRACKET_"
    while prefix in string or prefix in ordinary:
        prefix += "_"

    def protect(match):
        digits = match.group(0)[2:-1]
        number = int(digits[1:], 16) if digits[0].lower() == "x" else int(digits)
        return f"{prefix}{number}__"

    protected = sanitize_html(bracket.sub(protect, string))
    return protected.replace(f"{prefix}91__", "&#91;").replace(f"{prefix}93__", "&#93;")


def _make_field_annotation_optional(field_annotation: Any) -> Any:
    """Wrap annotation with None while preserving Annotated metadata."""
    if get_origin(field_annotation) is Annotated:
        annotation, *metadata = get_args(field_annotation)
        return Annotated[annotation | None, *metadata]

    return field_annotation | None


def make_optional(model_cls: type[PydanticBaseModel]) -> type[PydanticBaseModel]:
    """Class decorator that makes all model fields optional and defaults them to None."""
    optional_fields: dict[str, tuple[Any, FieldInfo]] = {}

    for field_name, field_info in model_cls.model_fields.items():
        optional_field_info = deepcopy(field_info)
        optional_field_info.default = None
        optional_field_info.default_factory = None

        optional_fields[field_name] = (
            _make_field_annotation_optional(field_info.annotation),
            optional_field_info,
        )

    optional_model = create_model(
        model_cls.__name__,
        __base__=model_cls,
        **cast(dict[str, Any], optional_fields),
    )
    optional_model.__module__ = model_cls.__module__
    return optional_model
