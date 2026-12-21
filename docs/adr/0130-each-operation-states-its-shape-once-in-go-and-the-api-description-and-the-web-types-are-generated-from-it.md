---
status: accepted
date: 2026-12-18
---

# Each Operation states its shape once in Go, and the API description and the web types are generated from it

The field names of a request body and of an answer were written by hand three times: in the JSON tags of the Go types, in the API description and in the web types. No import joined the copies, and the one check compared method and path. In 2026-12, six shapes of the API description named fields that qui never sent or left out fields that it did, and the Bulk action names existed in three lists.

Each handler now takes a typed entry that names its body type and its answer type. The handler reads its body and writes its JSON answer only through that entry, and the route registration reads the two types from the handler. This is the Operation shape. A generator on the permission rig derives from it the shapes of the API description, the web types and a table from each Operation to its shape. The web API client sends every request through that table. A lint rule stops a handler from reading a body or writing a JSON answer past the entry. The text, the example and the limits of a field are tags at the Go field, and so is its Incognito kind.

The generator derives what Go proves: the names, the types and the nesting. What Go does not prove stays a statement at the field: that a body must hold the field, that the field can be null, and that the API description lists its allowed values. Go's options for writing JSON say what qui sends, not what a body must hold.

Considered options:

- **A check that compares the three hand copies.** Rejected: it stops drift, but each field is still written three times, and the check needs a list from route to Go type, which is a fourth copy.
- **The API description as the source, with Go and web types generated from it.** Rejected: many answers are types of go-qbittorrent, which qui cannot generate.
- **A declaration at the route registration, with the handler unchanged.** Rejected: nothing ties it to what a handler that changes state reads and writes, because no test sends such a request (ADR 0087).
- **Handlers that return a value and an error.** Rejected: it rewrites every error answer for no gain in the shape.
- **One generated function for each Operation in the web.** Rejected: the method names of the web API client are used at 405 places and mocked in 128 test files, and the API description holds no function names. The table types the same calls.
- **A check of each answer in the browser.** Rejected: it costs time on every torrent list answer, and the compiler and the read walk already hold the shape.

Consequences: a handler has a third parameter, and a test that calls a handler directly passes it. The API description is one file with a hand-written part, the path entries, and a generated part, the shapes; a check holds the pointers between them. A type that reads or writes its own JSON states its wire shape, or the generator stops. The generator writes every keyword that the API description held before, and no form that the MCP reader of the API description cannot parse (ADR 0113). The generated web file is larger than the size limit of ADR 0078 and has a skip entry. A new identifying field gets its Incognito kind at the Go field; this is how the rule of ADR 0103, that a new sensitive field gets its type in the API types, is kept from now on. Path entries, multipart forms and the value types of query parameters stay hand-written.
