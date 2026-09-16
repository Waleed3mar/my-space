import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import metadata_plugins


class MetadataPluginMappingTests(unittest.TestCase):
    def test_stash_json_selector_and_normalization(self):
        payload = {
            "results": {
                "bindings": [
                    {
                        "person": {"value": "https://www.wikidata.org/entity/Q1"},
                        "label": {"value": "Example Person"},
                    },
                    {
                        "person": {"value": "https://www.wikidata.org/entity/Q2"},
                        "label": {"value": "Second Person"},
                    },
                ]
            }
        }
        config = {
            "Name": "results.bindings.#.label.value",
            "URLs": {
                "selector": "results.bindings.#.person.value",
                "postProcess": [
                    {
                        "replace": [
                            {
                                "regex": r"https://www.wikidata.org/entity/",
                                "with": "https://www.wikidata.org/wiki/",
                            }
                        ]
                    }
                ],
            },
        }

        rows = metadata_plugins._map_json_records(
            payload,
            config,
            {},
            lambda *_args, **_kwargs: {},
            search_mode=True,
        )

        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["Name"], "Example Person")
        self.assertEqual(rows[0]["URLs"], ["https://www.wikidata.org/wiki/Q1"])
        self.assertEqual(rows[1]["URLs"], ["https://www.wikidata.org/wiki/Q2"])

        candidate = metadata_plugins.normalize_performer(
            {
                "Name": "Example Person",
                "Aliases": "Example, E. Person",
                "Birthdate": "2000-01-01",
                "Country": "Exampleland",
                "URLs": ["https://www.wikidata.org/wiki/Q1"],
            },
            {"id": "stash-community.Test", "name": "Test", "provider_type": "stash-community"},
        )
        self.assertEqual(candidate["external_id"], "Q1")
        self.assertEqual(candidate["aliases"], ["Example", "E. Person"])
        self.assertEqual(candidate["birthdate"], "2000-01-01")

    def test_script_style_lowercase_result_normalizes(self):
        candidate = metadata_plugins.normalize_performer(
            {
                "name": "Script Person",
                "urls": ["https://example.test/name/nm123"],
                "images": ["https://example.test/image.jpg"],
                "gender": "Female",
                "birthdate": "1999-10-10",
                "details": "Biography",
            },
            {"id": "stash-community.Script", "name": "Script", "provider_type": "stash-community"},
        )
        self.assertEqual(candidate["name"], "Script Person")
        self.assertEqual(candidate["external_id"], "nm123")
        self.assertEqual(candidate["image_url"], "https://example.test/image.jpg")
        self.assertEqual(candidate["details"], "Biography")

    def test_details_derives_external_id_when_direct_url_result_omits_url(self):
        scraper = metadata_plugins.StashCommunityScraper.__new__(metadata_plugins.StashCommunityScraper)
        scraper.plugin = {
            "id": "stash-community.WikiData",
            "name": "Wikidata",
            "provider_type": "stash-community",
        }
        scraper.config = {
            "performerByURL": [
                {
                    "url": ["wikidata.org/wiki/"],
                    "action": "scrapeJson",
                    "queryURL": "{url}",
                    "scraper": "details",
                }
            ]
        }
        scraper._action_rows = mock.Mock(return_value=[{"Name": "Tom Hanks"}])

        candidate = scraper.details({"source_url": "https://www.wikidata.org/wiki/Q2263"})

        self.assertEqual(candidate["source_url"], "https://www.wikidata.org/wiki/Q2263")
        self.assertEqual(candidate["external_id"], "Q2263")

    def test_details_keeps_provider_identity_when_scraper_returns_social_urls(self):
        scraper = metadata_plugins.StashCommunityScraper.__new__(metadata_plugins.StashCommunityScraper)
        scraper.plugin = {
            "id": "stash-community.WikiData",
            "name": "Wikidata",
            "provider_type": "stash-community",
        }
        scraper.config = {
            "performerByURL": [
                {
                    "url": ["wikidata.org/wiki/"],
                    "action": "scrapeJson",
                    "queryURL": "{url}",
                    "scraper": "details",
                }
            ]
        }
        scraper._action_rows = mock.Mock(return_value=[{
            "Name": "Example Person",
            "URLs": ["https://instagram.com/example", "https://twitter.com/example"],
        }])

        candidate = scraper.details({
            "source_url": "https://www.wikidata.org/wiki/Q123",
            "external_id": "Q123",
        })

        self.assertEqual(candidate["source_url"], "https://www.wikidata.org/wiki/Q123")
        self.assertEqual(candidate["external_id"], "Q123")
        self.assertEqual(candidate["urls"][0], "https://www.wikidata.org/wiki/Q123")
        self.assertIn("https://instagram.com/example", candidate["urls"])

    def test_json_mapping_applies_split_after_javascript_style_postprocess(self):
        rows = metadata_plugins._map_json_records(
            {"urls": "https://one.test\nhttps://two.test"},
            {"URLs": {"selector": "urls", "split": "\n"}},
            {},
            lambda *_args, **_kwargs: {},
        )

        self.assertEqual(rows[0]["URLs"], ["https://one.test", "https://two.test"])

    def test_post_process_supports_stash_capture_groups(self):
        result = metadata_plugins._apply_replacements(
            "https://example.test/wiki/Q2263",
            [
                {"regex": r".+/wiki/(Q\d+)$", "with": "$1"},
                {"regex": r"^(Q\d+)$", "with": "entity-$1"},
            ],
        )
        self.assertEqual(result, "entity-Q2263")

    @unittest.skipUnless(metadata_plugins._javascript_runtime_available(), "Node/Electron runtime is required")
    def test_javascript_post_process_matches_stash_value_semantics(self):
        self.assertEqual(
            metadata_plugins._run_javascript_postprocess(
                "Active 2014 - Present",
                'const m = value.match(/\\d{4}/); return m ? m[0] : "";',
            ),
            "2014",
        )
        self.assertEqual(
            metadata_plugins._run_javascript_postprocess(
                '{"en":"Example Person","mul":"Fallback"}',
                'const { en, mul } = JSON.parse(value); return en || mul || "";',
            ),
            "Example Person",
        )
        self.assertEqual(
            metadata_plugins._run_javascript_postprocess(
                "70.4",
                "return Math.round(parseFloat(value) * 10) / 10;",
            ),
            "70.4",
        )

    @unittest.skipUnless(metadata_plugins._javascript_runtime_available(), "Node/Electron runtime is required")
    def test_javascript_post_process_times_out_instead_of_hanging_backend(self):
        with self.assertRaisesRegex(metadata_plugins.MetadataPluginError, "timed out"):
            metadata_plugins._run_javascript_postprocess("x", "while (true) {}")

    def test_gjson_object_projection_is_serialized_for_javascript_post_process(self):
        payload = {
            "entities": {
                "Q1": {
                    "labels": {"en": {"value": "Example Person"}},
                    "claims": {
                        "P2003": [
                            {"mainsnak": {"datavalue": {"value": "example_insta"}}},
                            {"mainsnak": {"datavalue": {"value": "second_insta"}}},
                        ]
                    },
                }
            }
        }
        values = metadata_plugins._selector_values(
            payload,
            '{"en":entities.*.labels.en.value,"insta":entities.*.claims.P2003.#.mainsnak.datavalue.value}',
        )

        self.assertEqual(len(values), 1)
        self.assertEqual(
            json.loads(values[0]),
            {"en": "Example Person", "insta": ["example_insta", "second_insta"]},
        )

    def test_metadata_custom_fields_excludes_empty_values(self):
        fields = metadata_plugins.metadata_custom_fields(
            {
                "birthdate": "1956-07-09",
                "height": "183",
                "aliases": ["Alias One", "Alias Two"],
                "source_url": "https://example.test/Q1",
                "hair_color": None,
            }
        )
        self.assertEqual(fields["aliases"], "Alias One, Alias Two")
        self.assertNotIn("hair_color", fields)

    def test_xpath_performer_search_maps_multiple_rows_with_common_selectors(self):
        scraper = metadata_plugins.StashCommunityScraper.__new__(metadata_plugins.StashCommunityScraper)
        scraper.plugin = {
            "id": "stash-community.XPathDemo",
            "name": "XPath Demo",
            "provider_type": "stash-community",
        }
        scraper.headers = {}
        scraper.config = {
            "performerByName": {
                "action": "scrapeXPath",
                "queryURL": "https://example.test/search?q={}",
                "scraper": "search",
            },
            "xPathScrapers": {
                "search": {
                    "common": {"$root": "//a[@class='performer']"},
                    "performer": {
                        "Name": "$root/span/text()",
                        "URLs": {
                            "selector": "$root/@href",
                            "postProcess": [
                                {"replace": [{"regex": "^/", "with": "https://example.test/"}]}
                            ],
                        },
                    },
                }
            },
        }
        document = metadata_plugins.lxml_html.fromstring(
            b"<html><body>"
            b"<a class='performer' href='/p/one'><span>One Person</span></a>"
            b"<a class='performer' href='/p/two'><span>Two Person</span></a>"
            b"</body></html>"
        )
        scraper._fetch_html = mock.Mock(return_value=document)

        results = scraper.search("person")

        self.assertEqual([item["name"] for item in results], ["One Person", "Two Person"])
        self.assertEqual(results[0]["source_url"], "https://example.test/p/one")
        self.assertEqual(results[1]["external_id"], "two")

    def test_scraper_analysis_records_all_content_types_and_blockers(self):
        with mock.patch.object(metadata_plugins, "_javascript_runtime_available", return_value=True):
            analysis = metadata_plugins.analyze_scraper_config({
                "performerByName": {"action": "scrapeXPath"},
                "performerByURL": [{"action": "scrapeXPath", "url": ["example.test"]}],
                "sceneByURL": [{"action": "stash", "url": ["example.test"]}],
                "driver": {"useCDP": True},
                "xPathScrapers": {
                    "demo": {
                        "performer": {
                            "Name": {
                                "selector": "//h1",
                                "postProcess": [{"javascript": "return value"}],
                            }
                        }
                    }
                },
            })

        self.assertIn("character.metadata.search", analysis["capabilities"])
        self.assertIn("stash.scene.url", analysis["capabilities"])
        self.assertEqual(analysis["capability_actions"]["character.metadata.lookup"], ["scrapeXPath"])
        self.assertEqual(analysis["content_types"], ["performer", "scene"])
        self.assertEqual(analysis["compatibility"]["status"], "partial")
        self.assertIn("stash", analysis["compatibility"]["unsupported_actions"])
        self.assertIn("useCDP", analysis["compatibility"]["unsupported_driver_features"])
        self.assertNotIn("javascript", analysis["compatibility"]["unsupported_postprocess"])


class _MemoryResponse:
    def __init__(self, payload: bytes):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return self.payload


class PluginPackageInstallTests(unittest.TestCase):
    def test_community_catalog_is_paginated_without_hiding_packages_after_200(self):
        manager = metadata_plugins.PluginManager(lambda: None)
        payload = [
            {"id": f"Scraper{i:03d}", "name": f"Scraper {i:03d}", "path": f"Scraper{i:03d}.zip"}
            for i in range(250)
        ]
        manager._fetch_yaml = mock.Mock(return_value=payload)

        page = manager.community_catalog(channel="develop", offset=200, limit=40)

        self.assertEqual(page["total"], 250)
        self.assertEqual(len(page["packages"]), 40)
        self.assertEqual(page["packages"][0]["id"], "Scraper200")
        self.assertTrue(page["has_more"])

    def test_community_package_is_checksum_verified_and_wrapped(self):
        import hashlib
        import io
        import sqlite3
        import zipfile

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            archive_buffer = io.BytesIO()
            with zipfile.ZipFile(archive_buffer, "w") as archive:
                archive.writestr(
                    "Demo.yml",
                    """name: Demo\nperformerByName:\n  action: scrapeJson\n  queryURL: https://example.test?q={}\n  scraper: search\njsonScrapers:\n  search:\n    performer:\n      Name: results.#.name\n""",
                )
            archive_bytes = archive_buffer.getvalue()
            digest = hashlib.sha256(archive_bytes).hexdigest()
            index_bytes = (
                f"- id: Demo\n  name: Demo\n  version: abc123\n  path: Demo.zip\n  sha256: {digest}\n"
            ).encode()

            db_path = root / "plugins.db"

            def connection_factory():
                connection = sqlite3.connect(db_path)
                connection.row_factory = sqlite3.Row
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plugin_installations (
                        id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT,
                        category TEXT NOT NULL, provider_type TEXT NOT NULL,
                        source_url TEXT, install_path TEXT NOT NULL,
                        manifest_json TEXT NOT NULL DEFAULT '{}', enabled BOOLEAN NOT NULL DEFAULT 1,
                        installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                    """
                )
                connection.commit()
                return connection

            original_plugin_data = metadata_plugins.PLUGIN_DATA_DIR
            original_installed = metadata_plugins.INSTALLED_DIR
            original_dependencies = metadata_plugins.DEPENDENCIES_DIR
            metadata_plugins.PLUGIN_DATA_DIR = root / "plugin_data"
            metadata_plugins.INSTALLED_DIR = metadata_plugins.PLUGIN_DATA_DIR / "installed"
            metadata_plugins.DEPENDENCIES_DIR = metadata_plugins.PLUGIN_DATA_DIR / "dependencies"

            def fake_http(url, *_args, **_kwargs):
                if url.endswith("index.yml"):
                    return _MemoryResponse(index_bytes)
                if url.endswith("Demo.zip"):
                    return _MemoryResponse(archive_bytes)
                raise AssertionError(f"Unexpected URL: {url}")

            try:
                with mock.patch.object(metadata_plugins, "_http_request", side_effect=fake_http):
                    manager = metadata_plugins.PluginManager(connection_factory)
                    plugin = manager.install_community("Demo", "develop")
                self.assertEqual(plugin["id"], "stash-community.Demo")
                self.assertIn("character.metadata.search", plugin["manifest"]["capabilities"])
                self.assertIn("stash.performer.name", plugin["manifest"]["capabilities"])
                self.assertEqual(
                    plugin["manifest"]["capability_actions"]["character.metadata.search"],
                    ["scrapeJson"],
                )
                self.assertEqual(plugin["manifest"]["permissions"], ["network"])
                self.assertTrue((Path(plugin["install_path"]) / "plugin.json").is_file())
            finally:
                metadata_plugins.PLUGIN_DATA_DIR = original_plugin_data
                metadata_plugins.INSTALLED_DIR = original_installed
                metadata_plugins.DEPENDENCIES_DIR = original_dependencies


if __name__ == "__main__":
    unittest.main()
