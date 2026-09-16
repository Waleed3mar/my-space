RULE_SCHEMA = {
    "scopes": [
        {"label": "Global (All Media)", "value": "Global"},
        {"label": "Mods", "value": "Mods"},
        {"label": "Knowledge Items", "value": "Knowledge"},
    ],
    "conditions": {
        "fields": [
            {
                "label": "Filename", "value": "filename", "type": "text",
                "scopes": ["Global", "Mods"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
            {
                "label": "Extension", "value": "extension", "type": "text",
                "scopes": ["Global", "Mods"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
            {
                "label": "Size (MB)", "value": "size_mb", "type": "number",
                "scopes": ["Global", "Mods"],
                "operators": ["equals", "gt", "lt"],
            },
            {
                "label": "Domain / Source", "value": "domain", "type": "text",
                "scopes": ["Global", "Mods"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
            {
                "label": "Title", "value": "title", "type": "text",
                "scopes": ["Knowledge"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
            {
                "label": "Content Text", "value": "content", "type": "text",
                "scopes": ["Knowledge"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
            {
                "label": "Tags", "value": "tags", "type": "list",
                "scopes": ["Global"],
                "operators": ["contains", "equals", "startswith", "endswith"],
            },
        ],
        "operators": [
            {"label": "Contains", "value": "contains"},
            {"label": "Equals", "value": "equals"},
            {"label": "Starts With", "value": "startswith"},
            {"label": "Ends With", "value": "endswith"},
            {"label": "Greater Than", "value": "gt"},
            {"label": "Less Than", "value": "lt"}
        ]
    },
    "actions": {
        "categories": [
            {
                "label": "EDIT",
                "value": "EDIT",
                "targets": [
                    {
                        "label": "Title",
                        "value": "title",
                        "scopes": ["Knowledge"],
                        "operations": ["Set", "Prepend", "Append", "Replace"]
                    },
                    {
                        "label": "Note / Description",
                        "value": "note",
                        "scopes": ["Knowledge"],
                        "operations": ["Set", "Append"]
                    }
                ]
            },
            {
                "label": "ORGANIZE",
                "value": "ORGANIZE",
                "targets": [
                    {
                        "label": "File",
                        "value": "file",
                        "scopes": ["Global", "Mods"],
                        "operations": ["Move", "Copy", "Rename"]
                    },
                    {
                        "label": "Tag",
                        "value": "tag",
                        "scopes": ["Global"],
                        "operations": ["Add", "Remove", "Clear"]
                    }
                ]
            }
        ]
    }
}

SMART_VARIABLES = [
    '{original_name}',
    '{date}',
    '{year}',
    '{domain}',
    '{extension}',
    '{size_mb}'
]
