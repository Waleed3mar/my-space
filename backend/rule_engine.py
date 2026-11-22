import os
import shutil
import datetime
import logging
from typing import Dict, Any, List
from rule_definitions import RULE_SCHEMA

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("RuleEngine")
RESERVED_MEDIA_STATE_TAGS = {"FAV", "HIDDEN"}


class RuleEngineError(RuntimeError):
    """Structured rule failure that callers can surface without parsing logs."""

    def __init__(self, code: str, message: str, *, rule_id=None, rule_name=None, action=None):
        super().__init__(message)
        self.code = code
        self.rule_id = rule_id
        self.rule_name = rule_name
        self.action = action

    def as_dict(self):
        return {
            "code": self.code,
            "message": str(self),
            "rule_id": self.rule_id,
            "rule_name": self.rule_name,
            "action": self.action,
        }


class RuleActionError(RuleEngineError):
    pass

def _get_safe_path(target_path: str) -> str:
    """
    Returns a safe path that doesn't overwrite existing files.
    Appends _1, _2, etc. if file exists.
    """
    if not os.path.exists(target_path):
        return target_path
    
    base, ext = os.path.splitext(target_path)
    counter = 1
    while os.path.exists(f"{base}_{counter}{ext}"):
        counter += 1
    return f"{base}_{counter}{ext}"

def _replace_smart_variables(text: str, item: Dict[str, Any]) -> str:
    """
    Replaces smart variables in the text with values from rule context.
    Supported: {original_name}, {date}, {year}, {extension}, {domain}, {size_mb}
    """
    if not text or not isinstance(text, str):
        return text
        
    now = datetime.datetime.now()
    
    replacements = {
        "{original_name}": item.get("filename", ""),
        "{date}": now.strftime("%Y-%m-%d"),
        "{year}": str(now.year),
        "{extension}": item.get("extension", "").lstrip('.'),
        "{domain}": item.get("domain", "Unknown"),
        "{size_mb}": str(item.get("size_mb", 0))
    }
    
    for key, val in replacements.items():
        text = text.replace(key, str(val))
    
    return text

def _check_condition(item: Dict[str, Any], condition: Dict[str, Any]) -> bool:
    """Evaluates a single condition against the item."""
    field = condition.get("field")
    operator = condition.get("operator")
    value = condition.get("value")

    field_def = next(
        (entry for entry in RULE_SCHEMA["conditions"]["fields"] if entry["value"] == field),
        None,
    )
    if not field_def:
        return False
    allowed_operators = field_def.get("operators") or []
    if allowed_operators and operator not in allowed_operators:
        return False
    
    item_val = item.get(field)
    
    # Handle numeric conversions for size
    if field == "size_mb":
        try:
            item_val = float(item_val) if item_val is not None else 0
            value = float(value)
        except (TypeError, ValueError):
            return False

    if isinstance(item_val, (list, tuple, set)):
        normalized_items = [str(entry).lower() for entry in item_val]
        normalized_value = str(value).lower()
        if operator == "equals":
            return normalized_value in normalized_items
        if operator == "contains":
            return any(normalized_value in entry for entry in normalized_items)
        if operator == "startswith":
            return any(entry.startswith(normalized_value) for entry in normalized_items)
        if operator == "endswith":
            return any(entry.endswith(normalized_value) for entry in normalized_items)
        return False

    # String normalization
    if isinstance(item_val, str):
        item_val = item_val.lower()
    if isinstance(value, str):
        value = value.lower()

    if operator == "equals":
        return str(item_val) == str(value)
    elif operator == "contains":
        return str(value) in str(item_val)
    elif operator == "startswith":
        return str(item_val).startswith(str(value))
    elif operator == "endswith":
        return str(item_val).endswith(str(value))
    elif operator == "gt":
        return item_val > value
    elif operator == "lt":
        return item_val < value
        
    return False

def _execute_action(item: Dict[str, Any], action: Dict[str, Any], undo_log=None) -> Dict[str, Any]:
    """
    Executes a single action. 
    Returns the modified item (metadata) to likely be saved later.
    """
    category = action.get("category")
    target = action.get("target")
    operation = action.get("operation")
    parameter = _replace_smart_variables(action.get("parameter", ""), item)
    undo_log = undo_log if undo_log is not None else []

    category_def = next(
        (entry for entry in RULE_SCHEMA["actions"]["categories"] if entry["value"] == category),
        None,
    )
    target_def = next(
        (entry for entry in (category_def or {}).get("targets", []) if entry["value"] == target),
        None,
    )
    if not category_def or not target_def or operation not in target_def.get("operations", []):
        raise RuleActionError(
            "unsupported_action",
            f"Unsupported rule action: {category}/{target}/{operation}",
            action=action,
        )
    
    logger.info(f"Executing Action: {category} {target} {operation} '{parameter}' on {item.get('filename')}")

    # --- EDIT METADATA ---
    if category == "EDIT":
        if target == "title":
            current_title = item.get("title", "") or item.get("filename", "")
            if operation == "Set":
                item["title"] = parameter
            elif operation == "Prepend":
                item["title"] = f"{parameter} {current_title}"
            elif operation == "Append":
                item["title"] = f"{current_title} {parameter}"
            elif operation == "Replace":
                # Parameter format expected: "old|new"
                if "|" not in parameter:
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Replace action requires an 'old|new' parameter.",
                        action=action,
                    )
                old, new = parameter.split("|", 1)
                if not old:
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Replace action requires a non-empty value before '|'.",
                        action=action,
                    )
                item["title"] = current_title.replace(old, new)

        elif target == "note":
            current_note = item.get("note", "")
            if operation == "Set":
                item["note"] = parameter
            elif operation == "Append":
                item["note"] = f"{current_note}\n{parameter}"

    # --- ORGANIZE FILES ---
    elif category == "ORGANIZE":
        if target == "file":
            file_path = item.get("file_path")
            if not file_path or not os.path.exists(file_path):
                raise RuleActionError(
                    "source_missing",
                    f"Rule source path was not found: {file_path}",
                    action=action,
                )

            dir_name = os.path.dirname(file_path)
            
            if operation == "Rename":
                new_name = str(parameter or "").strip()
                if (
                    not new_name
                    or os.path.basename(new_name) != new_name
                    or os.path.isabs(new_name)
                    or new_name in {'.', '..'}
                ):
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Rename action must contain a file name only, not a path.",
                        action=action,
                    )
                # Ensure extension is preserved if not provided in parameter
                if not os.path.splitext(new_name)[1]: 
                    new_name += item.get("extension", "")
                
                new_path = os.path.join(dir_name, new_name)
                new_path = _get_safe_path(new_path)
                
                try:
                    os.rename(file_path, new_path)
                except OSError as error:
                    raise RuleActionError(
                        "file_action_failed",
                        f"Rename failed: {error}",
                        action=action,
                    ) from error
                undo_log.append(("move", new_path, file_path))
                item["file_path"] = new_path
                item["filename"] = os.path.basename(new_path)

            elif operation == "Move":
                # Parameter should be a directory path
                target_dir = str(parameter or "").strip()
                if not target_dir:
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Move action requires a target directory.",
                        action=action,
                    )
                if not os.path.isabs(target_dir):
                    # Resolve relative to current file if not absolute (optional logic, usually absolute preferred)
                    target_dir = os.path.join(dir_name, target_dir)
                
                try:
                    if not os.path.exists(target_dir):
                        os.makedirs(target_dir)
                    new_path = os.path.join(target_dir, os.path.basename(file_path))
                    new_path = _get_safe_path(new_path)
                    shutil.move(file_path, new_path)
                except (OSError, shutil.Error) as error:
                    raise RuleActionError(
                        "file_action_failed",
                        f"Move failed: {error}",
                        action=action,
                    ) from error
                undo_log.append(("move", new_path, file_path))
                item["file_path"] = new_path
                item["filename"] = os.path.basename(new_path)
            
            elif operation == "Copy":
                target_dir = str(parameter or "").strip()
                if not target_dir:
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Copy action requires a target directory.",
                        action=action,
                    )
                if not os.path.isabs(target_dir):
                    target_dir = os.path.join(dir_name, target_dir)
                try:
                    if not os.path.exists(target_dir):
                        os.makedirs(target_dir)
                    new_path = os.path.join(target_dir, os.path.basename(file_path))
                    new_path = _get_safe_path(new_path)
                    if os.path.isdir(file_path):
                        shutil.copytree(file_path, new_path)
                    else:
                        shutil.copy2(file_path, new_path)
                    # We typically don't update item path on copy, as the 'main' item stays put
                except (OSError, shutil.Error) as error:
                    raise RuleActionError(
                        "file_action_failed",
                        f"Copy failed: {error}",
                        action=action,
                    ) from error
                undo_log.append(("delete", new_path, None))

        elif target == "tag":
            current_tags = item.get("tags", [])
            if isinstance(current_tags, str):
                current_tags = [t.strip() for t in current_tags.split(",")]
            else:
                current_tags = list(current_tags or [])
            
            if operation == "Add":
                if not str(parameter or "").strip():
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Add tag action produced an empty tag name.",
                        action=action,
                    )
                if str(parameter).strip().upper() in RESERVED_MEDIA_STATE_TAGS:
                    raise RuleActionError(
                        "reserved_tag",
                        "FAV and HIDDEN are reserved media states, not taxonomy tags.",
                        action=action,
                    )
                if parameter not in current_tags:
                    current_tags.append(parameter)
            elif operation == "Remove":
                if not str(parameter or "").strip():
                    raise RuleActionError(
                        "invalid_action_parameter",
                        "Remove tag action produced an empty tag name.",
                        action=action,
                    )
                if str(parameter).strip().upper() in RESERVED_MEDIA_STATE_TAGS:
                    raise RuleActionError(
                        "reserved_tag",
                        "FAV and HIDDEN are reserved media states, not taxonomy tags.",
                        action=action,
                    )
                if parameter in current_tags:
                    current_tags.remove(parameter)
            elif operation == "Clear":
                current_tags = []
            
            item["tags"] = current_tags

    # --- LEGACY LINK PROJECTS ---
    # Kept only so an old on-disk rule can still be interpreted. New rules do
    # not advertise this action because My Space has no persistent Project model.
    elif category == "LINK":
        if target == "project":
            if operation == "Assign":
                item["project_id"] = parameter # Contextual ID or Name

    return item

def load_active_rules(scope: str = "Global") -> list:
    """Load the active automation rules for a scope (one DB read)."""
    from database import get_db_connection

    conn = None
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        # "Global" is the media-library scope (see rule_definitions), not a
        # wildcard. A media rule must never reorganize installed mods or future
        # Knowledge items merely because their filenames happen to match.
        cursor.execute("SELECT * FROM automation_rules WHERE active = 1 AND scope = ?", (scope,))
        return [dict(row) for row in cursor.fetchall()]
    except Exception as e:
        raise RuleEngineError(
            "rule_load_failed",
            f"Could not load {scope} automation rules: {e}",
        ) from e
    finally:
        if conn is not None:
            conn.close()


def apply_rules(item_data: Dict[str, Any], scope: str = "Global", rules: list = None) -> Dict[str, Any]:
    """
    Main Entry Point.
    Fetches active rules matching the scope and executes them on the item.
    """
    import json

    # Rule evaluation returns a transformed snapshot. Do not mutate the caller's
    # object/list references before the full rule pass has succeeded.
    item_data = dict(item_data)
    if isinstance(item_data.get("tags"), list):
        item_data["tags"] = list(item_data["tags"])
    logger.info(f"Applying Rules (Scope: {scope}) on {item_data.get('filename')}")
    if rules is None:
        rules = load_active_rules(scope)

    undo_log = []
    try:
        for rule in rules:
            conditions = json.loads(rule['conditions']) if rule['conditions'] else []
            actions = json.loads(rule['actions']) if rule['actions'] else []
            if not isinstance(conditions, list) or not isinstance(actions, list):
                raise RuleEngineError(
                    "invalid_rule_payload",
                    f"Rule '{rule.get('name')}' conditions/actions must be arrays.",
                    rule_id=rule.get('id'),
                    rule_name=rule.get('name'),
                )
            
            # Check ALL conditions (AND logic by default for now)
            match = True
            if conditions:
                for cond in conditions:
                    if not _check_condition(item_data, cond):
                        match = False
                        break
            
            if match:
                logger.info(f"Rule Matched: {rule['name']}")
                for action in actions:
                    if not isinstance(action, dict):
                        raise RuleEngineError(
                            "invalid_rule_payload",
                            f"Rule '{rule.get('name')}' contains a non-object action.",
                            rule_id=rule.get('id'),
                            rule_name=rule.get('name'),
                        )
                    category_def = next(
                        (entry for entry in RULE_SCHEMA["actions"]["categories"] if entry["value"] == action.get("category")),
                        None,
                    )
                    target_def = next(
                        (entry for entry in (category_def or {}).get("targets", []) if entry["value"] == action.get("target")),
                        None,
                    )
                    if not target_def or scope not in target_def.get("scopes", []):
                        raise RuleEngineError(
                            "scope_incompatible_action",
                            f"Rule '{rule.get('name')}' action {action.get('category')}/{action.get('target')} is not valid for {scope} scope.",
                            rule_id=rule.get('id'),
                            rule_name=rule.get('name'),
                            action=action,
                        )
                    item_data = _execute_action(item_data, action, undo_log)
    except RuleEngineError as error:
        if 'rule' in locals():
            if error.rule_id is None:
                error.rule_id = rule.get('id')
            if error.rule_name is None:
                error.rule_name = rule.get('name')
        rollback_error = _rollback_rule_side_effects(undo_log)
        if rollback_error:
            raise RuleEngineError(
                "rule_rollback_failed",
                f"{error}. Rule rollback also failed: {rollback_error}",
                rule_id=error.rule_id,
                rule_name=error.rule_name,
                action=error.action,
            ) from rollback_error
        raise
    except Exception as error:
        rollback_error = _rollback_rule_side_effects(undo_log)
        rule_id = rule.get('id') if 'rule' in locals() else None
        rule_name = rule.get('name') if 'rule' in locals() else None
        if rollback_error:
            raise RuleEngineError(
                "rule_rollback_failed",
                f"Rule '{rule_name}' failed: {error}. Rollback also failed: {rollback_error}",
                rule_id=rule_id,
                rule_name=rule_name,
            ) from rollback_error
        raise RuleEngineError(
            "invalid_rule_payload" if isinstance(error, (json.JSONDecodeError, TypeError, ValueError, KeyError, AttributeError)) else "rule_execution_failed",
            f"Rule '{rule_name}' failed: {error}",
            rule_id=rule_id,
            rule_name=rule_name,
        ) from error

    return item_data


def _rollback_rule_side_effects(undo_log):
    """Best-effort rollback for filesystem actions completed by a failed rule pass."""
    first_error = None
    for operation, source, target in reversed(undo_log or []):
        try:
            if operation == "move":
                if os.path.exists(source) and not os.path.exists(target):
                    target_parent = os.path.dirname(target)
                    if target_parent:
                        os.makedirs(target_parent, exist_ok=True)
                    shutil.move(source, target)
            elif operation == "delete" and os.path.exists(source):
                if os.path.isdir(source):
                    shutil.rmtree(source)
                else:
                    os.remove(source)
        except (OSError, shutil.Error) as error:
            if first_error is None:
                first_error = error
    return first_error
