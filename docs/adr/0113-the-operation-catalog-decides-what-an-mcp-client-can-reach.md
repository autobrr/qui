---
status: accepted
date: 2026-12-02
---

# The Operation catalog decides what an MCP client can reach

One MCP tool for each route would always be behind the API, and every route as a tool would let a model that a torrent name tricked delete data or send a stored credential to a new address. The Operation catalog is generated from the routes and gives each Operation a Reach. A route that only reads is General with no line, and CI fails on any other new route until one line gives its Reach. An Operation that sets an address that qui or qBittorrent calls with a stored credential, or that sets or runs a program, is Off limits. A delete is Destructive and runs only while Allow deletes is on. qui shows no confirmation dialog of its own, because in a test a host accepted such a dialog with nobody at the desk.

## Consequences

- `internal/mcp/operations.json` holds one line for each Operation: its route, the Permission that a probe of the route found, and its Reach. It is the one file to review for what an MCP client can reach. The Reach lines that the walk reads are in `internal/api/mcp_catalog_reach_test.go`.
- The catalog does not copy the API description. The Operation tools read the summary, the parameters and the body from the embedded `openapi.yaml`, so an edit of the API description does not make the catalog stale.
- A read whose documented answer is not JSON (a file, an image, a stream) also fails CI until an Off limits line covers it, because an Operation tool cannot pass it on.
