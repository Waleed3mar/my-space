import os
import shutil
import datetime
import logging
from typing import Dict, Any, List
from rule_definitions import RULE_SCHEMA

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("RuleEngine")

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

def _execute_action(item: Dict[str, Any], action: Dict[str, Any]) -> Dict[str, Any]:
    """
    Executes a single action. 
    Returns the modified item (metadata) to likely be saved later.
    """
    category = action.get("category")
    target = action.get("target")
    operation = action.get("operation")
    parameter = _replace_smart_variables(action.get("parameter", ""), item)
    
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
                if "|" in parameter:
                    old, new = parameter.split("|", 1)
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
                logger.warning(f"File path not found for execution: {file_path}")
                return item

            dir_name = os.path.dirname(file_path)
            
            if operation == "Rename":
                new_name = parameter
                # Ensure extension is preserved if not provided in parameter
                if not os.path.splitext(new_name)[1]: 
                    new_name += item.get("extension", "")
                
                new_path = os.path.join(dir_name, new_name)
                new_path = _get_safe_path(new_path)
                
                try:
                    os.rename(file_path, new_path)
                    item["file_path"] = new_path
                    item["filename"] = os.path.basename(new_path)
                except Exception as e:
                    logger.error(f"Rename failed: {e}")

            elif operation == "Move":
                # Parameter should be a directory path
                target_dir = parameter
                if not os.path.isabs(target_dir):
                    # Resolve relative to current file if not absolute (optional logic, usually absolute preferred)
                    target_dir = os.path.join(dir_name, target_dir)
                
                if not os.path.exists(target_dir):
                    os.makedirs(target_dir)

                new_path = os.path.join(target_dir, os.path.basename(file_path))
                new_path = _get_safe_path(new_path)

                try:
                    shutil.move(file_path, new_path)
                    item["file_path"] = new_path
                except Exception as e:
                    logger.error(f"Move failed: {e}")
            
            elif operation == "Copy":
                target_dir = parameter
                if not os.path.isabs(target_dir):
                    target_dir = os.path.join(dir_name, target_dir)
                if not os.path.exists(target_dir):
                    os.makedirs(target_dir)
                
                new_path = os.path.join(target_dir, os.path.basename(file_path))
                new_path = _get_safe_path(new_path)

                try:
                    if os.path.isdir(file_path):
                        shutil.copytree(file_path, new_path)
                    else:
                        shutil.copy2(file_path, new_path)
                    # We typically don't update item path on copy, as the 'main' item stays put
                except Exception as e:
                    logger.error(f"Copy failed: {e}")

        elif target == "tag":
            current_tags = item.get("tags", [])
            if isinstance(current_tags, str):
                current_tags = [t.strip() for t in current_tags.split(",")]
            
            if operation == "Add":
                if parameter not in current_tags:
                    current_tags.append(parameter)
            elif operation == "Remove":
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

def apply_rules(item_data: Dict[str, Any], scope: str = "Global") -> Dict[str, Any]:
    """
    Main Entry Point.
    Fetches active rules matching the scope and executes them on the item.
    """
    from database import get_db_connection
    import json

    logger.info(f"Applying Rules (Scope: {scope}) on {item_data.get('filename')}")
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM automation_rules WHERE active = 1 AND (scope = ? OR scope = 'Global')", (scope,))
        rules = [dict(row) for row in cursor.fetchall()]
        conn.close()
    except Exception as e:
        logger.error(f"DB Error fetching rules: {e}")
        return item_data

    for rule in rules:
        try:
            conditions = json.loads(rule['conditions']) if rule['conditions'] else []
            actions = json.loads(rule['actions']) if rule['actions'] else []
            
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
                    item_data = _execute_action(item_data, action)
                    
        except Exception as e:
            logger.error(f"Error applying rule {rule.get('name')}: {e}")

    return item_data
