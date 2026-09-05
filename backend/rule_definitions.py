RULE_SCHEMA = {
    "conditions": {
        "fields": [
            {"label": "Filename", "value": "filename", "type": "text"},
            {"label": "Extension", "value": "extension", "type": "text"},
            {"label": "Size (MB)", "value": "size_mb", "type": "number"},
            {"label": "Domain / Source", "value": "domain", "type": "text"},
            {"label": "Content Text", "value": "content", "type": "text"},
            {"label": "Tags", "value": "tags", "type": "list"}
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
                        "operations": ["Set", "Prepend", "Append", "Replace"]
                    },
                    {
                        "label": "Note / Description",
                        "value": "note",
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
                        "operations": ["Move", "Copy", "Rename"]
                    },
                    {
                        "label": "Tag",
                        "value": "tag",
                        "operations": ["Add", "Remove", "Clear"]
                    }
                ]
            },
            {
                "label": "LINK",
                "value": "LINK",
                "targets": [
                    {
                        "label": "Project",
                        "value": "project",
                        "operations": ["Assign"]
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
