from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import uuid
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional

import yaml
from lxml import etree, html as lxml_html


BASE_DIR = Path(__file__).resolve().parent
PLUGIN_DATA_DIR = BASE_DIR / "plugin_data"
INSTALLED_DIR = PLUGIN_DATA_DIR / "installed"
DEPENDENCIES_DIR = PLUGIN_DATA_DIR / "dependencies"

COMMUNITY_SOURCES = {
    "stable": "https://stashapp.github.io/CommunityScrapers/stable/index.yml",
    "develop": "https://stashapp.github.io/CommunityScrapers/develop/index.yml",
}
COMMUNITY_REPOSITORY_ARCHIVE = "https://github.com/stashapp/CommunityScrapers/archive/refs/heads/master.zip"

SUPPORTED_STASH_ACTIONS = {"scrapeJson", "scrapeXPath", "script"}
JAVASCRIPT_RUNNER = BASE_DIR / "js_postprocess_runner.js"

SCRAPE_DEFINITION_CAPABILITIES = {
    "performerByName": ("performer", "name", "character.metadata.search"),
    "performerByFragment": ("performer", "fragment", "character.metadata.fragment"),
    "performerByURL": ("performer", "url", "character.metadata.lookup"),
    "sceneByName": ("scene", "name", "stash.scene.name"),
    "sceneByFragment": ("scene", "fragment", "stash.scene.fragment"),
    "sceneByQueryFragment": ("scene", "query-fragment", "stash.scene.query-fragment"),
    "sceneByURL": ("scene", "url", "stash.scene.url"),
    "galleryByFragment": ("gallery", "fragment", "stash.gallery.fragment"),
    "galleryByURL": ("gallery", "url", "stash.gallery.url"),
    "imageByFragment": ("image", "fragment", "stash.image.fragment"),
    "imageByURL": ("image", "url", "stash.image.url"),
    "groupByURL": ("group", "url", "stash.group.url"),
    "movieByURL": ("group", "url", "stash.group.url"),
}


class MetadataPluginError(RuntimeError):
    pass


def _http_request(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 25):
    request = urllib.request.Request(url, headers=headers or {})
    return urllib.request.urlopen(request, timeout=timeout)


def _safe_extract(archive: zipfile.ZipFile, destination: Path):
    destination = destination.resolve()
    for member in archive.infolist():
        member_path = (destination / member.filename).resolve()
        if os.path.commonpath([str(destination), str(member_path)]) != str(destination):
            raise MetadataPluginError("Plugin package contains an unsafe path")
    archive.extractall(destination)


def _package_record(item: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(item.get("id") or ""),
        "name": str(item.get("name") or item.get("id") or ""),
        "version": str(item.get("version") or ""),
        "date": str(item.get("date") or ""),
        "path": str(item.get("path") or ""),
        "sha256": str(item.get("sha256") or ""),
        "requires": [str(v) for v in (item.get("requires") or [])],
        "metadata": item.get("metadata") if isinstance(item.get("metadata"), dict) else {},
    }


def _definition_actions(value: Any) -> List[Dict[str, Any]]:
    if isinstance(value, dict):
        return [value]
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    return []


def _collect_postprocess_features(value: Any, found: Optional[set[str]] = None) -> set[str]:
    found = found if found is not None else set()
    if isinstance(value, dict):
        for key, child in value.items():
            if key == "postProcess" and isinstance(child, list):
                for operation in child:
                    if isinstance(operation, dict):
                        found.update(str(name) for name in operation.keys())
            elif key in {"replace", "subScraper", "parseDate"}:
                found.add(key)
            _collect_postprocess_features(child, found)
    elif isinstance(value, list):
        for child in value:
            _collect_postprocess_features(child, found)
    return found


def _javascript_runtime() -> Optional[tuple[str, bool]]:
    configured = os.environ.get("MY_SPACE_NODE_EXECUTABLE")
    if configured and Path(configured).is_file():
        return configured, os.environ.get("MY_SPACE_NODE_IS_ELECTRON") == "1"
    executable = shutil.which("node") or shutil.which("node.exe")
    return (executable, False) if executable else None


def _javascript_runtime_available() -> bool:
    return JAVASCRIPT_RUNNER.is_file() and _javascript_runtime() is not None


def analyze_scraper_config(config: Dict[str, Any]) -> Dict[str, Any]:
    capabilities: List[str] = []
    capability_actions: Dict[str, List[str]] = {}
    content_types: set[str] = set()
    actions: set[str] = set()

    for definition_key, (content_type, scrape_mode, capability) in SCRAPE_DEFINITION_CAPABILITIES.items():
        definitions = _definition_actions(config.get(definition_key))
        if not definitions:
            continue
        content_types.add(content_type)
        generic_capability = f"stash.{content_type}.{scrape_mode}"
        for value in (capability, generic_capability):
            if value not in capabilities:
                capabilities.append(value)
        definition_actions = sorted({str(item.get("action") or "") for item in definitions if item.get("action")})
        actions.update(definition_actions)
        capability_actions[capability] = definition_actions
        capability_actions[generic_capability] = definition_actions

    driver = config.get("driver") if isinstance(config.get("driver"), dict) else {}
    driver_features: List[str] = []
    for key in ("headers", "cookies", "clicks"):
        if driver.get(key):
            driver_features.append(key)
    for key in ("useCDP", "useSurf"):
        if driver.get(key):
            driver_features.append(key)
    if driver.get("sleep"):
        driver_features.append("sleep")

    postprocess_features = sorted(_collect_postprocess_features(config))
    unsupported_actions = sorted(action for action in actions if action not in SUPPORTED_STASH_ACTIONS)
    unsupported_driver_features = sorted(
        feature for feature in driver_features if feature in {"clicks", "useCDP", "useSurf", "sleep"}
    )
    unsupported_postprocess = sorted(
        feature
        for feature in postprocess_features
        if feature == "javascript" and not _javascript_runtime_available()
    )
    status = "supported"
    if unsupported_actions or unsupported_driver_features or unsupported_postprocess:
        status = "partial"

    return {
        "capabilities": capabilities,
        "capability_actions": capability_actions,
        "content_types": sorted(content_types),
        "actions": sorted(actions),
        "compatibility": {
            "status": status,
            "supported_actions": sorted(SUPPORTED_STASH_ACTIONS),
            "unsupported_actions": unsupported_actions,
            "driver_features": sorted(driver_features),
            "unsupported_driver_features": unsupported_driver_features,
            "postprocess_features": postprocess_features,
            "unsupported_postprocess": unsupported_postprocess,
        },
    }


def _driver_headers(config: Dict[str, Any]) -> Dict[str, str]:
    headers = {"Accept": "application/json,text/plain,*/*"}
    for header in ((config.get("driver") or {}).get("headers") or []):
        if not isinstance(header, dict):
            continue
        key = header.get("Key") or header.get("key")
        value = header.get("Value") or header.get("value")
        if key and value:
            headers[str(key)] = str(value)
    headers.setdefault("User-Agent", "My-Space-Metadata/0.1")
    return headers


def _split_projection_items(value: str) -> List[str]:
    items: List[str] = []
    start = 0
    quote: Optional[str] = None
    escaped = False
    depth = 0
    for index, char in enumerate(value):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in {'"', "'"}:
            quote = char
        elif char in "([{":
            depth += 1
        elif char in ")]}":
            depth = max(0, depth - 1)
        elif char == "," and depth == 0:
            items.append(value[start:index].strip())
            start = index + 1
    tail = value[start:].strip()
    if tail:
        items.append(tail)
    return items


def _split_projection_pair(value: str) -> tuple[Optional[str], str]:
    quote: Optional[str] = None
    escaped = False
    depth = 0
    for index, char in enumerate(value):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in {'"', "'"}:
            quote = char
        elif char in "([{":
            depth += 1
        elif char in ")]}":
            depth = max(0, depth - 1)
        elif char == ":" and depth == 0:
            raw_key = value[:index].strip()
            selector = value[index + 1:].strip()
            if raw_key.startswith('"') and raw_key.endswith('"'):
                try:
                    raw_key = json.loads(raw_key)
                except json.JSONDecodeError:
                    raw_key = raw_key[1:-1]
            elif raw_key.startswith("'") and raw_key.endswith("'"):
                raw_key = raw_key[1:-1]
            return str(raw_key), selector
    return None, value.strip()


def _selector_plain_values(payload: Any, selector: str) -> List[Any]:
    if not selector:
        return []

    values: List[Any] = [payload]
    for part in selector.split("."):
        next_values: List[Any] = []
        for value in values:
            if part == "*" and isinstance(value, dict):
                next_values.extend(value.values())
            elif part == "#" and isinstance(value, list):
                next_values.extend(value)
            elif isinstance(value, dict) and part in value:
                next_values.append(value[part])
            elif isinstance(value, list) and part.isdigit():
                index = int(part)
                if 0 <= index < len(value):
                    next_values.append(value[index])
        values = next_values
        if not values:
            break
    return [value for value in values if value is not None]


def _projection_key(selector: str) -> str:
    parts = [part for part in selector.split(".") if part not in {"#", "*"}]
    return parts[-1] if parts else selector


def _selector_projection(payload: Any, selector: str) -> Optional[str]:
    selector = selector.strip()
    if len(selector) < 2 or selector[0] not in "{[" or selector[-1] not in "}]":
        return None

    body = selector[1:-1].strip()
    items = _split_projection_items(body)
    if selector[0] == "[":
        projected: List[Any] = []
        for item in items:
            values = _selector_plain_values(payload, item)
            if not values:
                projected.append(None)
            elif len(values) == 1:
                projected.append(values[0])
            else:
                projected.append(values)
        return json.dumps(projected, ensure_ascii=False, separators=(",", ":"))

    projected_object: Dict[str, Any] = {}
    for item in items:
        key, path = _split_projection_pair(item)
        if not path:
            continue
        values = _selector_plain_values(payload, path)
        if not values:
            projected_value: Any = None
        elif len(values) == 1 and "#" not in path:
            projected_value = values[0]
        else:
            projected_value = values
        projected_object[key or _projection_key(path)] = projected_value
    return json.dumps(projected_object, ensure_ascii=False, separators=(",", ":"))


def _selector_values(payload: Any, selector: str) -> List[str]:
    if not selector:
        return []

    projection = _selector_projection(payload, selector)
    if projection is not None:
        return [projection]

    values = _selector_plain_values(payload, selector)

    result: List[str] = []
    for value in values:
        if value is None:
            continue
        if isinstance(value, (str, int, float, bool)):
            result.append(str(value))
    return result


def _run_javascript_postprocess(value: str, source: Any) -> str:
    runtime = _javascript_runtime()
    if runtime is None or not JAVASCRIPT_RUNNER.is_file():
        raise MetadataPluginError("JavaScript post-processing requires the bundled Node/Electron runtime")

    executable, is_electron = runtime
    env = os.environ.copy()
    if is_electron:
        env["ELECTRON_RUN_AS_NODE"] = "1"
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    try:
        process = subprocess.run(
            [executable, "--disallow-code-generation-from-strings", str(JAVASCRIPT_RUNNER)],
            input=json.dumps({"value": value, "source": str(source or "")}, ensure_ascii=False),
            text=True,
            capture_output=True,
            timeout=1.5,
            env=env,
            creationflags=creationflags,
        )
    except subprocess.TimeoutExpired as exc:
        raise MetadataPluginError("JavaScript post-processing timed out") from exc
    except OSError as exc:
        raise MetadataPluginError(f"JavaScript post-processing failed to start: {exc}") from exc

    stdout = (process.stdout or "").strip()
    try:
        payload = json.loads(stdout) if stdout else {}
    except json.JSONDecodeError as exc:
        detail = (process.stderr or stdout or "invalid JavaScript runner response").strip()
        raise MetadataPluginError(f"JavaScript post-processing failed: {detail}") from exc
    if process.returncode != 0 or not payload.get("ok"):
        detail = str(payload.get("error") or process.stderr or "JavaScript post-processing failed").strip()
        raise MetadataPluginError(detail)
    return "" if payload.get("value") is None else str(payload.get("value"))


def _python_replacement(value: Any) -> str:
    replacement = "" if value is None else str(value)
    return re.sub(r"\$(\d+)", r"\\g<\1>", replacement)


def _apply_replacements(value: str, rules: Iterable[Dict[str, Any]]) -> str:
    result = value
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        pattern = str(rule.get("regex") or "")
        if not pattern:
            continue
        result = re.sub(pattern, _python_replacement(rule.get("with")), result)
    return result


def _go_date_layout_to_strptime(layout: str) -> str:
    tokens = {
        "Monday": "%A",
        "Mon": "%a",
        "January": "%B",
        "Jan": "%b",
        "2006": "%Y",
        "06": "%y",
        "02": "%d",
        "2": "%d",
        "01": "%m",
        "1": "%m",
        "15": "%H",
        "03": "%I",
        "3": "%I",
        "04": "%M",
        "4": "%M",
        "05": "%S",
        "5": "%S",
        "PM": "%p",
        "pm": "%p",
    }
    pattern = "|".join(re.escape(token) for token in sorted(tokens, key=len, reverse=True))
    return re.sub(pattern, lambda match: tokens[match.group(0)], layout)


def _parse_stash_date(value: str, layout: str) -> str:
    lowered = value.strip().casefold()
    if lowered in {"today", "yesterday"}:
        date_value = datetime.now()
        if lowered == "yesterday":
            date_value -= timedelta(days=1)
        return date_value.strftime("%Y-%m-%d")
    if layout == "unix":
        try:
            return datetime.fromtimestamp(int(value)).strftime("%Y-%m-%d")
        except (TypeError, ValueError, OSError, OverflowError):
            return value
    if not layout:
        return value
    try:
        return datetime.strptime(value.strip(), _go_date_layout_to_strptime(layout)).strftime("%Y-%m-%d")
    except ValueError:
        return value


def _postprocess_operations(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    configured = spec.get("postProcess")
    if isinstance(configured, list) and configured:
        return [item for item in configured if isinstance(item, dict)]

    operations: List[Dict[str, Any]] = []
    if spec.get("replace"):
        operations.append({"replace": spec.get("replace")})
    if spec.get("subScraper"):
        operations.append({"subScraper": spec.get("subScraper")})
    if spec.get("parseDate"):
        operations.append({"parseDate": spec.get("parseDate")})
    return operations


def _apply_stash_postprocess(
    value: str,
    operations: Iterable[Dict[str, Any]],
    sub_scrape: Optional[Callable[[str, Dict[str, Any]], str]] = None,
) -> str:
    result = value
    for operation in operations or []:
        if not isinstance(operation, dict):
            continue
        if "replace" in operation:
            result = _apply_replacements(result, operation.get("replace") or []).strip()
        elif "parseDate" in operation:
            result = _parse_stash_date(result, str(operation.get("parseDate") or ""))
        elif "map" in operation:
            mapping = operation.get("map") or {}
            if isinstance(mapping, dict) and result in mapping:
                result = str(mapping[result])
        elif operation.get("feetToCm"):
            parts = re.findall(r"\d+(?:\.\d+)?", result)
            feet = float(parts[0]) if parts else 0.0
            inches = float(parts[1]) if len(parts) > 1 else 0.0
            result = str(round(feet * 30.48 + inches * 2.54))
        elif operation.get("lbToKg"):
            try:
                result = str(round(float(result.strip()) * 0.45359237))
            except ValueError:
                pass
        elif operation.get("subtractDays"):
            try:
                result = (datetime.now() - timedelta(days=int(result.strip()))).strftime("%Y-%m-%d")
            except ValueError:
                pass
        elif "subScraper" in operation:
            if sub_scrape is None:
                raise MetadataPluginError("This scraper uses subScraper in a context My Space cannot execute")
            spec = operation.get("subScraper") or {}
            if isinstance(spec, dict):
                result = sub_scrape(result, spec)
        elif "javascript" in operation:
            result = _run_javascript_postprocess(result, operation.get("javascript"))
    return result


def _post_process_value(
    value: str,
    operations: Iterable[Dict[str, Any]],
    headers: Dict[str, str],
    fetch_json: Callable[[str, Dict[str, str]], Any],
) -> str:
    def sub_scrape(url: str, spec: Dict[str, Any]) -> str:
        selector = str(spec.get("selector") or "")
        if not selector or not url:
            return ""
        nested = fetch_json(url, headers)
        nested_values = _selector_values(nested, selector)
        if not nested_values:
            return ""
        if spec.get("concat") is not None:
            nested_value = str(spec.get("concat") or "").join(nested_values)
        else:
            nested_value = nested_values[0]
        return _apply_stash_postprocess(nested_value, _postprocess_operations(spec), sub_scrape)

    return _apply_stash_postprocess(value, operations, sub_scrape)


def _map_json_records(
    payload: Any,
    field_config: Dict[str, Any],
    headers: Dict[str, str],
    fetch_json: Callable[[str, Dict[str, str]], Any],
    search_mode: bool = False,
) -> List[Dict[str, Any]]:
    mapped: Dict[str, List[str]] = {}
    for field_name, spec in (field_config or {}).items():
        if isinstance(spec, str):
            selector = spec
            concat = None
            split = None
            post_process = []
        elif isinstance(spec, dict):
            selector = str(spec.get("selector") or "")
            concat = spec.get("concat")
            split = spec.get("split")
            post_process = spec.get("postProcess") or []
        else:
            continue

        values = _selector_values(payload, selector)
        values = [
            _post_process_value(value, post_process, headers, fetch_json)
            for value in values
        ]
        values = [value for value in values if value != ""]
        if concat is not None and values:
            values = [str(concat).join(values)]
        if split not in (None, "") and values:
            split_values: List[str] = []
            separator = str(split)
            for value in values:
                split_values.extend(part for part in str(value).split(separator) if part != "")
            values = split_values
        mapped[field_name] = values

    multi_value_fields = {"URLs", "Images", "Aliases"}
    row_sources = [
        values
        for field_name, values in mapped.items()
        if search_mode or field_name not in multi_value_fields
    ]
    row_count = max((len(values) for values in row_sources), default=0)
    if row_count == 0 and any(mapped.values()):
        row_count = 1
    if row_count == 0:
        return []

    rows: List[Dict[str, Any]] = [{} for _ in range(row_count)]
    for field_name, values in mapped.items():
        if not values:
            continue
        if field_name in multi_value_fields and not search_mode:
            flattened: List[Any] = []
            for value in values:
                if isinstance(value, list):
                    flattened.extend(value)
                else:
                    flattened.append(value)
            rows[0][field_name] = flattened
            continue
        if field_name in {"URLs", "Images"}:
            if row_count > 1 and len(values) == row_count:
                for index, value in enumerate(values):
                    rows[index][field_name] = [value]
            else:
                rows[0][field_name] = list(values)
            continue
        for index, value in enumerate(values[:row_count]):
            rows[index][field_name] = value
    return rows


def _first(value: Any) -> Optional[str]:
    if isinstance(value, list):
        return str(value[0]) if value else None
    if value is None:
        return None
    return str(value)


def _raw_value(raw: Dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in raw and raw[key] not in (None, ""):
            return raw[key]
    return None


def _split_aliases(value: Any) -> List[str]:
    if isinstance(value, list):
        parts = value
    else:
        parts = re.split(r"\s*,\s*", str(value or ""))
    return [str(part).strip() for part in parts if str(part).strip()]


def _external_id_from_url(source_url: Optional[str]) -> Optional[str]:
    if not source_url:
        return None
    parsed = urllib.parse.urlparse(str(source_url))
    return parsed.path.rstrip("/").split("/")[-1] or None


def normalize_performer(raw: Dict[str, Any], plugin: Dict[str, Any]) -> Dict[str, Any]:
    raw_urls = _raw_value(raw, "URLs", "urls")
    urls = raw_urls if isinstance(raw_urls, list) else []
    raw_url = _raw_value(raw, "URL", "url")
    if raw_url:
        urls = [str(raw_url), *urls]
    urls = list(dict.fromkeys(str(url) for url in urls if url))
    source_url = urls[0] if urls else None
    raw_images = _raw_value(raw, "Images", "images")
    images = raw_images if isinstance(raw_images, list) else []
    raw_image = _raw_value(raw, "Image", "image")
    if raw_image:
        images = [str(raw_image), *images]
    images = list(dict.fromkeys(str(url) for url in images if url))

    external_id = _external_id_from_url(source_url)

    aliases = _split_aliases(_raw_value(raw, "Aliases", "aliases"))
    normalized = {
        "provider_id": plugin["id"],
        "provider_name": plugin["name"],
        "provider_type": plugin.get("provider_type"),
        "external_id": external_id,
        "source_url": source_url,
        "name": _first(_raw_value(raw, "Name", "name")),
        "aliases": aliases,
        "gender": _first(_raw_value(raw, "Gender", "gender")),
        "birthdate": _first(_raw_value(raw, "Birthdate", "birthdate")),
        "death_date": _first(_raw_value(raw, "DeathDate", "death_date")),
        "country": _first(_raw_value(raw, "Country", "country")),
        "ethnicity": _first(_raw_value(raw, "Ethnicity", "ethnicity")),
        "eye_color": _first(_raw_value(raw, "EyeColor", "eye_color")),
        "hair_color": _first(_raw_value(raw, "HairColor", "hair_color")),
        "height": _first(_raw_value(raw, "Height", "height")),
        "weight": _first(_raw_value(raw, "Weight", "weight")),
        "career_start": _first(_raw_value(raw, "CareerStart", "career_start")),
        "career_end": _first(_raw_value(raw, "CareerEnd", "career_end")),
        "details": _first(_raw_value(raw, "Details", "details")),
        "image_url": images[0] if images else None,
        "image_urls": images,
        "urls": urls,
        "raw": raw,
    }
    return normalized


class PluginManager:
    def __init__(self, connection_factory: Callable[[], Any]):
        self.connection_factory = connection_factory
        self._community_character_provider_cache: Optional[List[Dict[str, Any]]] = None
        INSTALLED_DIR.mkdir(parents=True, exist_ok=True)
        DEPENDENCIES_DIR.mkdir(parents=True, exist_ok=True)

    def _fetch_yaml(self, url: str) -> Any:
        with _http_request(url, {"User-Agent": "My-Space-Plugin-Manager/0.1"}) as response:
            return yaml.safe_load(response.read())

    def _community_index(self, channel: str = "develop") -> List[Dict[str, Any]]:
        source_url = COMMUNITY_SOURCES.get(channel)
        if not source_url:
            raise MetadataPluginError("Unknown CommunityScrapers channel")
        payload = self._fetch_yaml(source_url)
        return [_package_record(item) for item in (payload or []) if isinstance(item, dict)]

    def community_catalog(
        self,
        channel: str = "develop",
        query: str = "",
        offset: int = 0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        packages = self._community_index(channel)
        needle = query.strip().casefold()
        if needle:
            packages = [
                package for package in packages
                if needle in package["id"].casefold() or needle in package["name"].casefold()
            ]
        total = len(packages)
        safe_offset = max(0, int(offset))
        safe_limit = max(1, min(int(limit), 100))
        page = packages[safe_offset:safe_offset + safe_limit]
        return {
            "packages": page,
            "total": total,
            "offset": safe_offset,
            "limit": safe_limit,
            "has_more": safe_offset + len(page) < total,
        }

    def community_packages(
        self,
        channel: str = "develop",
        query: str = "",
        limit: int = 50,
        offset: int = 0,
    ) -> List[Dict[str, Any]]:
        return self.community_catalog(channel, query, offset, limit)["packages"]

    def _community_character_provider_catalog(self, channel: str = "develop") -> List[Dict[str, Any]]:
        if self._community_character_provider_cache is not None:
            return list(self._community_character_provider_cache)

        packages = {item["id"].casefold(): item for item in self._community_index(channel)}
        try:
            with _http_request(
                COMMUNITY_REPOSITORY_ARCHIVE,
                {"User-Agent": "My-Space-Plugin-Manager/0.1"},
                timeout=45,
            ) as response:
                archive_bytes = response.read()
        except Exception as exc:
            raise MetadataPluginError(f"Could not load Stash CommunityScrapers catalog: {exc}") from exc

        providers: List[Dict[str, Any]] = []
        try:
            with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
                for member in archive.infolist():
                    normalized_name = member.filename.replace("\\", "/")
                    if "/scrapers/" not in normalized_name or not normalized_name.lower().endswith((".yml", ".yaml")):
                        continue
                    package_id = Path(normalized_name).stem
                    package = packages.get(package_id.casefold())
                    if not package:
                        continue
                    try:
                        config = yaml.safe_load(archive.read(member).decode("utf-8-sig")) or {}
                    except (UnicodeError, yaml.YAMLError):
                        continue
                    if not isinstance(config, dict):
                        continue
                    analysis = analyze_scraper_config(config)
                    if "performer" not in analysis["content_types"]:
                        continue
                    capabilities = analysis["capabilities"]
                    providers.append({
                        **package,
                        "scraper_name": str(config.get("name") or package["name"]),
                        "capabilities": capabilities,
                        "capability_actions": analysis["capability_actions"],
                        "actions": analysis["actions"],
                        "compatibility": analysis["compatibility"],
                        "supports_name_search": "character.metadata.search" in capabilities,
                        "supports_url_lookup": "character.metadata.lookup" in capabilities,
                    })
        except zipfile.BadZipFile as exc:
            raise MetadataPluginError("Stash CommunityScrapers catalog archive is invalid") from exc

        providers.sort(key=lambda item: (str(item.get("scraper_name") or item["name"]).casefold(), item["id"].casefold()))
        self._community_character_provider_cache = providers
        return list(providers)

    def community_character_providers(
        self,
        channel: str = "develop",
        query: str = "",
        offset: int = 0,
        limit: int = 300,
    ) -> Dict[str, Any]:
        providers = self._community_character_provider_catalog(channel)
        needle = query.strip().casefold()
        if needle:
            providers = [
                item for item in providers
                if needle in item["id"].casefold()
                or needle in item["name"].casefold()
                or needle in str(item.get("scraper_name") or "").casefold()
            ]
        total = len(providers)
        safe_offset = max(0, int(offset))
        safe_limit = max(1, min(int(limit), 300))
        page = providers[safe_offset:safe_offset + safe_limit]
        return {
            "providers": page,
            "total": total,
            "offset": safe_offset,
            "limit": safe_limit,
            "has_more": safe_offset + len(page) < total,
        }

    def _community_package_by_id(self, package_id: str, channel: str) -> Optional[Dict[str, Any]]:
        needle = package_id.casefold()
        return next((item for item in self._community_index(channel) if item["id"].casefold() == needle), None)

    def install_community(self, package_id: str, channel: str = "develop") -> Dict[str, Any]:
        source_url = COMMUNITY_SOURCES.get(channel)
        if not source_url:
            raise MetadataPluginError("Unknown CommunityScrapers channel")
        package = self._community_package_by_id(package_id, channel)
        if not package:
            raise MetadataPluginError(f"Community scraper package not found: {package_id}")
        if not package["path"]:
            raise MetadataPluginError("Community scraper package does not define a download path")

        for dependency_id in package.get("requires") or []:
            self._install_community_dependency(dependency_id, channel)

        package_url = urllib.parse.urljoin(source_url, package["path"])
        plugin_id = f"stash-community.{package['id']}"
        install_dir = INSTALLED_DIR / plugin_id
        temp_dir = PLUGIN_DATA_DIR / f".install-{uuid.uuid4().hex}"
        temp_zip = temp_dir / "package.zip"
        unpack_dir = temp_dir / "unpacked"
        temp_dir.mkdir(parents=True, exist_ok=True)
        unpack_dir.mkdir(parents=True, exist_ok=True)

        try:
            with _http_request(package_url, {"User-Agent": "My-Space-Plugin-Manager/0.1"}) as response:
                temp_zip.write_bytes(response.read())
            digest = hashlib.sha256(temp_zip.read_bytes()).hexdigest()
            if package["sha256"] and digest.casefold() != package["sha256"].casefold():
                raise MetadataPluginError("Community scraper package checksum does not match its index")

            with zipfile.ZipFile(temp_zip) as archive:
                _safe_extract(archive, unpack_dir)

            scraper_files = sorted([*unpack_dir.rglob("*.yml"), *unpack_dir.rglob("*.yaml")])
            if not scraper_files:
                raise MetadataPluginError("Community scraper package has no YAML scraper definition")
            preferred = next(
                (path for path in scraper_files if path.stem.casefold() == package["id"].casefold()),
                scraper_files[0],
            )
            config = yaml.safe_load(preferred.read_text(encoding="utf-8-sig")) or {}
            if not isinstance(config, dict):
                raise MetadataPluginError("Scraper definition is not a YAML object")

            analysis = analyze_scraper_config(config)
            capabilities = analysis["capabilities"]
            actions = analysis["actions"]

            permissions = ["network"]
            if "script" in {action.casefold() for action in actions}:
                permissions.append("execute-script")

            manifest = {
                "schema_version": 1,
                "id": plugin_id,
                "name": str(config.get("name") or package["name"]),
                "version": package["version"],
                "category": "metadata.scraper",
                "provider_type": "stash-community",
                "entry": preferred.relative_to(unpack_dir).as_posix(),
                "capabilities": capabilities,
                "capability_actions": analysis["capability_actions"],
                "content_types": analysis["content_types"],
                "permissions": permissions,
                "actions": actions,
                "compatibility": analysis["compatibility"],
                "source": {
                    "kind": "stash-community",
                    "channel": channel,
                    "index_url": source_url,
                    "package_url": package_url,
                    "package_id": package["id"],
                    "sha256": digest,
                    "date": package["date"],
                },
            }

            if install_dir.exists():
                shutil.rmtree(install_dir)
            install_dir.mkdir(parents=True, exist_ok=True)
            for child in unpack_dir.iterdir():
                target = install_dir / child.name
                if child.is_dir():
                    shutil.copytree(child, target)
                else:
                    shutil.copy2(child, target)
            (install_dir / "plugin.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

            conn = self.connection_factory()
            try:
                conn.execute(
                    """
                    INSERT INTO plugin_installations
                        (id, name, version, category, provider_type, source_url, install_path, manifest_json, enabled, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
                    ON CONFLICT(id) DO UPDATE SET
                        name=excluded.name,
                        version=excluded.version,
                        category=excluded.category,
                        provider_type=excluded.provider_type,
                        source_url=excluded.source_url,
                        install_path=excluded.install_path,
                        manifest_json=excluded.manifest_json,
                        updated_at=CURRENT_TIMESTAMP
                    """,
                    (
                        plugin_id,
                        manifest["name"],
                        manifest["version"],
                        manifest["category"],
                        manifest["provider_type"],
                        source_url,
                        str(install_dir),
                        json.dumps(manifest),
                    ),
                )
                conn.commit()
            finally:
                conn.close()
            return self.get(plugin_id)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

    def _install_community_dependency(
        self,
        package_id: str,
        channel: str,
        seen: Optional[set[str]] = None,
    ):
        seen = seen if seen is not None else set()
        dependency_key = package_id.casefold()
        if dependency_key in seen:
            return
        seen.add(dependency_key)

        source_url = COMMUNITY_SOURCES.get(channel)
        package = self._community_package_by_id(package_id, channel)
        if not source_url or not package:
            raise MetadataPluginError(f"Community scraper dependency not found: {package_id}")
        for nested_dependency in package.get("requires") or []:
            self._install_community_dependency(nested_dependency, channel, seen)
        package_url = urllib.parse.urljoin(source_url, package["path"])
        dependency_dir = DEPENDENCIES_DIR / package["id"]
        temp_dir = PLUGIN_DATA_DIR / f".dependency-{uuid.uuid4().hex}"
        temp_zip = temp_dir / "package.zip"
        unpack_dir = temp_dir / "unpacked"
        temp_dir.mkdir(parents=True, exist_ok=True)
        unpack_dir.mkdir(parents=True, exist_ok=True)
        try:
            with _http_request(package_url, {"User-Agent": "My-Space-Plugin-Manager/0.1"}) as response:
                temp_zip.write_bytes(response.read())
            digest = hashlib.sha256(temp_zip.read_bytes()).hexdigest()
            if package["sha256"] and digest.casefold() != package["sha256"].casefold():
                raise MetadataPluginError(f"Dependency checksum mismatch: {package_id}")
            with zipfile.ZipFile(temp_zip) as archive:
                _safe_extract(archive, unpack_dir)
            if dependency_dir.exists():
                shutil.rmtree(dependency_dir)
            dependency_dir.mkdir(parents=True, exist_ok=True)
            for child in unpack_dir.iterdir():
                target = dependency_dir / child.name
                if child.is_dir():
                    shutil.copytree(child, target)
                else:
                    shutil.copy2(child, target)
            (dependency_dir / "__init__.py").touch(exist_ok=True)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

    def list(self, category: Optional[str] = None) -> List[Dict[str, Any]]:
        conn = self.connection_factory()
        try:
            if category:
                rows = conn.execute(
                    "SELECT * FROM plugin_installations WHERE category = ? ORDER BY name COLLATE NOCASE",
                    (category,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM plugin_installations ORDER BY name COLLATE NOCASE").fetchall()
        finally:
            conn.close()
        return [self._row_to_plugin(row) for row in rows]

    def get(self, plugin_id: str) -> Dict[str, Any]:
        conn = self.connection_factory()
        try:
            row = conn.execute("SELECT * FROM plugin_installations WHERE id = ?", (plugin_id,)).fetchone()
        finally:
            conn.close()
        if not row:
            raise MetadataPluginError(f"Plugin not installed: {plugin_id}")
        return self._row_to_plugin(row)

    def set_enabled(self, plugin_id: str, enabled: bool) -> Dict[str, Any]:
        conn = self.connection_factory()
        try:
            cursor = conn.execute(
                "UPDATE plugin_installations SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (1 if enabled else 0, plugin_id),
            )
            if cursor.rowcount == 0:
                raise MetadataPluginError(f"Plugin not installed: {plugin_id}")
            conn.commit()
        finally:
            conn.close()
        return self.get(plugin_id)

    @staticmethod
    def _row_to_plugin(row: Any) -> Dict[str, Any]:
        manifest = json.loads(row["manifest_json"] or "{}")
        if row["provider_type"] == "stash-community" and manifest.get("entry"):
            try:
                entry_path = Path(row["install_path"]) / manifest["entry"]
                config = yaml.safe_load(entry_path.read_text(encoding="utf-8-sig")) or {}
                if isinstance(config, dict):
                    analysis = analyze_scraper_config(config)
                    manifest["capabilities"] = list(dict.fromkeys([
                        *(manifest.get("capabilities") or []),
                        *analysis["capabilities"],
                    ]))
                    manifest["capability_actions"] = analysis["capability_actions"]
                    manifest["content_types"] = analysis["content_types"]
                    manifest["actions"] = analysis["actions"]
                    manifest["compatibility"] = analysis["compatibility"]
            except (OSError, UnicodeError, yaml.YAMLError):
                pass
        return {
            "id": row["id"],
            "name": row["name"],
            "version": row["version"],
            "category": row["category"],
            "provider_type": row["provider_type"],
            "source_url": row["source_url"],
            "install_path": row["install_path"],
            "enabled": bool(row["enabled"]),
            "manifest": manifest,
        }


class StashCommunityScraper:
    def __init__(self, plugin: Dict[str, Any]):
        self.plugin = plugin
        manifest = plugin.get("manifest") or {}
        entry = manifest.get("entry")
        if not entry:
            raise MetadataPluginError("Installed scraper plugin has no entry file")
        self.path = Path(plugin["install_path"]) / entry
        if not self.path.is_file():
            raise MetadataPluginError("Installed scraper entry file is missing")
        self.config = yaml.safe_load(self.path.read_text(encoding="utf-8-sig")) or {}
        self.headers = _driver_headers(self.config)

    def _headers_for_url(self, url: str) -> Dict[str, str]:
        headers = dict(self.headers)
        driver = self.config.get("driver") if isinstance(self.config.get("driver"), dict) else {}
        request_host = urllib.parse.urlparse(url).hostname or ""
        cookies: Dict[str, str] = {}
        for cookie_group in driver.get("cookies") or []:
            if not isinstance(cookie_group, dict):
                continue
            cookie_url = str(cookie_group.get("CookieURL") or "")
            cookie_host = urllib.parse.urlparse(cookie_url).hostname or ""
            if cookie_host and request_host and request_host != cookie_host and not request_host.endswith(f".{cookie_host}"):
                continue
            for cookie in cookie_group.get("Cookies") or []:
                if not isinstance(cookie, dict):
                    continue
                name = str(cookie.get("Name") or "").strip()
                value = str(cookie.get("Value") or "")
                if name and value:
                    cookies[name] = value
        if cookies:
            headers["Cookie"] = "; ".join(f"{name}={value}" for name, value in cookies.items())
        return headers

    def _unsupported_driver_features(self) -> List[str]:
        driver = self.config.get("driver") if isinstance(self.config.get("driver"), dict) else {}
        features: List[str] = []
        if driver.get("useCDP"):
            features.append("useCDP")
        if driver.get("useSurf"):
            features.append("useSurf")
        if driver.get("clicks"):
            features.append("clicks")
        if driver.get("sleep"):
            features.append("sleep")
        return features

    def _ensure_http_driver_supported(self):
        unsupported = self._unsupported_driver_features()
        if unsupported:
            raise MetadataPluginError(
                "This CommunityScraper requires browser driver features My Space does not support yet: "
                + ", ".join(unsupported)
            )

    def _fetch_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        try:
            with _http_request(url, headers or self.headers) as response:
                body = response.read()
        except Exception as exc:
            raise MetadataPluginError(f"Metadata provider request failed: {exc}") from exc
        try:
            return json.loads(body.decode("utf-8-sig"))
        except Exception as exc:
            raise MetadataPluginError("Metadata provider did not return valid JSON") from exc

    def _fetch_html(self, url: str) -> Any:
        self._ensure_http_driver_supported()
        try:
            with _http_request(url, self._headers_for_url(url)) as response:
                body = response.read()
        except Exception as exc:
            raise MetadataPluginError(f"Metadata provider request failed: {exc}") from exc
        try:
            return lxml_html.fromstring(body, base_url=url)
        except Exception as exc:
            raise MetadataPluginError("Metadata provider did not return valid HTML") from exc

    @staticmethod
    def _xpath_text(value: Any) -> str:
        if isinstance(value, etree._Comment):
            text = etree.tostring(value, encoding="unicode")
        elif isinstance(value, etree._Element):
            text = "".join(value.itertext())
        elif value is None:
            return ""
        else:
            text = str(value)
        return re.sub(r"\s+", " ", text).strip()

    def _xpath_values(
        self,
        document: Any,
        selector: str,
        input_url: str,
        common: Optional[Dict[str, Any]] = None,
    ) -> List[str]:
        resolved = selector
        for key, value in (common or {}).items():
            resolved = resolved.replace(str(key), str(value))
        resolved = resolved.replace("{inputURL}", input_url)
        resolved = resolved.replace("{inputHostname}", urllib.parse.urlparse(input_url).hostname or "")
        try:
            values = document.xpath(resolved)
        except Exception as exc:
            raise MetadataPluginError(f"Invalid XPath selector {resolved!r}: {exc}") from exc
        if not isinstance(values, list):
            values = [values]
        return [text for text in (self._xpath_text(value) for value in values) if text]

    def _xpath_field_values(
        self,
        document: Any,
        spec: Any,
        input_url: str,
        common: Optional[Dict[str, Any]],
        search_mode: bool,
    ) -> List[str]:
        if isinstance(spec, str):
            spec_dict: Dict[str, Any] = {"selector": spec}
        elif isinstance(spec, dict):
            spec_dict = spec
        else:
            return []

        fixed = spec_dict.get("fixed")
        if fixed not in (None, ""):
            fixed_value = str(fixed).replace("{inputURL}", input_url)
            fixed_value = fixed_value.replace("{inputHostname}", urllib.parse.urlparse(input_url).hostname or "")
            return [fixed_value]

        selector = str(spec_dict.get("selector") or "")
        if not selector:
            return []
        values = self._xpath_values(document, selector, input_url, common)
        if not values:
            return []

        def sub_scrape(value: str, nested_spec: Dict[str, Any]) -> str:
            nested_url = urllib.parse.urljoin(input_url, value)
            nested_document = self._fetch_html(nested_url)
            nested_values = self._xpath_field_values(
                nested_document,
                nested_spec,
                nested_url,
                None,
                False,
            )
            return nested_values[0] if nested_values else ""

        operations = _postprocess_operations(spec_dict)
        concat = spec_dict.get("concat")
        split = spec_dict.get("split")
        if concat is not None:
            combined = str(concat).join(values)
            processed = _apply_stash_postprocess(combined, operations, sub_scrape)
            values = processed.split(str(split)) if split not in (None, "") else [processed]
        else:
            processed_values: List[str] = []
            for value in values:
                processed = _apply_stash_postprocess(value, operations, sub_scrape)
                if split not in (None, ""):
                    processed_values.extend(processed.split(str(split)))
                else:
                    processed_values.append(processed)
            values = processed_values

        values = [value for value in values if value != ""]
        if search_mode:
            return values
        return list(dict.fromkeys(values))

    def _map_xpath_records(
        self,
        document: Any,
        field_config: Dict[str, Any],
        input_url: str,
        common: Optional[Dict[str, Any]],
        search_mode: bool,
    ) -> List[Dict[str, Any]]:
        mapped: Dict[str, List[str]] = {}
        for field_name, spec in (field_config or {}).items():
            if field_name == "Tags":
                continue
            mapped[field_name] = self._xpath_field_values(
                document,
                spec,
                input_url,
                common,
                search_mode,
            )

        row_count = max((len(values) for values in mapped.values()), default=0)
        if row_count == 0:
            return []
        rows: List[Dict[str, Any]] = [{} for _ in range(row_count)]
        for field_name, values in mapped.items():
            if not values:
                continue
            if field_name in {"URLs", "Images"} and not search_mode:
                rows[0][field_name] = list(values)
                continue
            for index, value in enumerate(values[:row_count]):
                if field_name in {"URLs", "Images"}:
                    rows[index][field_name] = [value]
                else:
                    rows[index][field_name] = value
        return rows

    def _action_rows(self, action: Dict[str, Any], query_url: str, search_mode: bool = False) -> List[Dict[str, Any]]:
        action_name = str(action.get("action") or "")
        scraper_name = action.get("scraper")
        if action_name == "scrapeJson":
            scraper = (self.config.get("jsonScrapers") or {}).get(scraper_name) or {}
            performer_fields = scraper.get("performer") or {}
            headers = self._headers_for_url(query_url)
            payload = self._fetch_json(query_url, headers)
            return _map_json_records(
                payload,
                performer_fields,
                headers,
                self._fetch_json,
                search_mode=search_mode,
            )
        if action_name == "scrapeXPath":
            scraper_map = self.config.get("xPathScrapers") or self.config.get("xpathScrapers") or {}
            scraper = scraper_map.get(scraper_name) or {}
            performer_fields = scraper.get("performer") or {}
            if not performer_fields:
                raise MetadataPluginError(f"XPath scraper {scraper_name!r} has no performer mapping")
            document = self._fetch_html(query_url)
            return self._map_xpath_records(
                document,
                performer_fields,
                query_url,
                scraper.get("common") if isinstance(scraper.get("common"), dict) else None,
                search_mode,
            )
        raise MetadataPluginError(
            f"This My Space adapter does not support Stash performer action {action_name or 'none'}"
        )

    def _run_script(self, action: Dict[str, Any], fragment: Dict[str, Any]) -> Any:
        command = [str(part) for part in (action.get("script") or [])]
        if not command:
            raise MetadataPluginError("Script scraper does not define a command")
        if command[0].casefold() in {"python", "python3", "py"}:
            command[0] = sys.executable

        env = os.environ.copy()
        dependency_parent = str(DEPENDENCIES_DIR)
        existing_path = env.get("PYTHONPATH", "")
        env["PYTHONPATH"] = dependency_parent + (os.pathsep + existing_path if existing_path else "")
        try:
            process = subprocess.run(
                command,
                cwd=str(self.path.parent),
                input=json.dumps(fragment, ensure_ascii=False),
                text=True,
                capture_output=True,
                timeout=45,
                env=env,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise MetadataPluginError(f"Community scraper script failed to start: {exc}") from exc
        if process.returncode != 0:
            detail = (process.stderr or process.stdout or "script failed").strip().splitlines()
            raise MetadataPluginError(detail[-1] if detail else "Community scraper script failed")
        stdout = process.stdout.strip()
        if not stdout:
            raise MetadataPluginError("Community scraper script returned no data")
        try:
            return json.loads(stdout)
        except json.JSONDecodeError:
            lines = [line for line in stdout.splitlines() if line.strip()]
            for line in reversed(lines):
                try:
                    return json.loads(line)
                except json.JSONDecodeError:
                    continue
            raise MetadataPluginError("Community scraper script returned invalid JSON")

    def search(self, name: str) -> List[Dict[str, Any]]:
        action = self.config.get("performerByName")
        if not isinstance(action, dict):
            raise MetadataPluginError("This provider does not support performer search by name")
        action_name = str(action.get("action") or "")
        if action_name == "script":
            script_result = self._run_script(action, {"name": name.strip()})
            rows = script_result if isinstance(script_result, list) else [script_result]
        else:
            query_url = str(action.get("queryURL") or "")
            if not query_url:
                raise MetadataPluginError("Performer name scraper has no query URL")
            query_url = query_url.replace("{}", urllib.parse.quote_plus(name.strip()))
            rows = self._action_rows(action, query_url, search_mode=True)
        normalized = [normalize_performer(row, self.plugin) for row in rows if isinstance(row, dict)]
        return [item for item in normalized if item.get("name")]

    def details(self, candidate: Dict[str, Any]) -> Dict[str, Any]:
        url = str(candidate.get("source_url") or "")
        if not url:
            raise MetadataPluginError("Metadata candidate has no source URL")
        definitions = self.config.get("performerByURL") or []
        action = next(
            (
                item for item in definitions
                if isinstance(item, dict)
                and any(fragment in url for fragment in (item.get("url") or []))
            ),
            None,
        )
        if not action:
            raise MetadataPluginError("Provider has no performer URL scraper matching this result")

        action_name = str(action.get("action") or "")
        if action_name == "script":
            script_result = self._run_script(action, {"url": url})
            rows = script_result if isinstance(script_result, list) else [script_result]
        else:
            query_url = str(action.get("queryURL") or "{url}").replace("{url}", url)
            replacements = ((action.get("queryURLReplace") or {}).get("url") or [])
            query_url = _apply_replacements(query_url, replacements)
            rows = self._action_rows(action, query_url, search_mode=False)
        if not rows:
            raise MetadataPluginError("Provider returned no performer details")
        detailed = normalize_performer(rows[0], self.plugin)
        detailed["urls"] = list(dict.fromkeys([url, *detailed.get("urls", [])]))
        detailed["source_url"] = url
        detailed["external_id"] = candidate.get("external_id") or _external_id_from_url(url)
        return detailed


def metadata_custom_fields(candidate: Dict[str, Any]) -> Dict[str, Any]:
    aliases = candidate.get("aliases") or []
    pairs = {
        "birthdate": candidate.get("birthdate"),
        "death_date": candidate.get("death_date"),
        "ethnicity": candidate.get("ethnicity"),
        "eye_color": candidate.get("eye_color"),
        "hair_color": candidate.get("hair_color"),
        "height": candidate.get("height"),
        "weight": candidate.get("weight"),
        "career_start": candidate.get("career_start"),
        "career_end": candidate.get("career_end"),
        "aliases": ", ".join(aliases) if aliases else None,
        "source_url": candidate.get("source_url"),
    }
    return {key: value for key, value in pairs.items() if value not in (None, "", [])}
