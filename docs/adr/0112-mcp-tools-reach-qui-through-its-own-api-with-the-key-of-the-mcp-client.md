---
status: accepted
date: 2026-12-02
---

# MCP tools reach qui through its own API with the key of the MCP client

The first brief for MCP had each tool call qui's services. We run each tool call as a request to qui's own API inside the process, with the API key of the MCP client and with no Audience. Each Permission, Instance limit, Browser-only refusal and Hidden form then holds for MCP without a second copy, and a new route needs no MCP code. A lint rule forbids the MCP package to import the services, the qBittorrent client, the database and the handlers.

## Consequences

- The MCP endpoint is open to every API key, as ADR 0040 allows for a route that holds no private data of its own: each tool call is a request that needs the Permission of its route.
- A tool answer leaves through the MCP SDK, not through `RespondJSON` of ADR 0107. The inner request still leaves its route through `RespondJSON`, with no Audience, so each Secret shape applies before the tool reads the answer.
