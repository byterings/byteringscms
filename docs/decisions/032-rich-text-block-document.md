# ADR-032: Rich text uses a validated block document

**Status:** Accepted  
**Date:** 2026-12-04

## Context

CMS authors need structured headings, paragraphs, quotations, code, and lists.
Persisting arbitrary HTML would make every read surface responsible for
sanitizing and safely rendering tenant-provided markup. A plain string cannot
represent these structures or formatting in a portable way.

## Decision

Add a `richtext` metadata field whose value is a versionable JSON document:

```json
{
  "type": "doc",
  "blocks": [
    { "type": "heading", "level": 2, "text": "Welcome", "marks": ["bold"] },
    { "type": "paragraph", "text": "Content is plain text." }
  ]
}
```

Supported block types are paragraph, heading, quote, code, bullet, and
ordered. Heading levels are 1–3. The only inline marks are bold and italic.
Block text is always text data; HTML is not a supported markup language and
must never be rendered as HTML. Shared validation enforces exact object shapes,
block and character limits, valid heading levels, and allowed marks. Field
metadata sets those limits. Admin Studio edits blocks through typed controls;
API and generated SDK contracts use the exported `RichTextDocument` type.

## Consequences

- The content format is portable across the Admin Studio, SDK, and customer
  frontends without depending on an editor vendor.
- Consumers must render text values as text and map the typed block/mark values
  to their own presentation components.
- Adding HTML, links, embeds, or nested lists requires an explicit schema and
  security review rather than accepting arbitrary markup.
- Existing field values and migrations are unaffected; this adds a new field
  type to the metadata registry.
