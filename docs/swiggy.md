# Swiggy Food MCP discovery

The session’s installed tools and plugin search supplied no authenticated Swiggy connector. Swiggy’s official Food reference documents restaurant search, restaurant menus, dish search, cart updates, payment, order placement and tracking. Competition enrollment alone does not establish access to these services. [Swiggy Food tools](https://mcp.swiggy.com/builders/docs/reference/food/)

The server-side adapter in `src/integrations/swiggy.ts` connects to the documented Food MCP endpoint. It negotiates a supported MCP version, sends the initialized notification, enumerates advertised tools and invokes `search_menu` only when present. It passes the search text and configured latitude and longitude, then normalizes the returned names, vendors, prices and availability. Swiggy documents stateless Streamable HTTP with JSON responses. [MCP protocol](https://mcp.swiggy.com/builders/docs/reference/mcp-protocol/) · [Dish search](https://mcp.swiggy.com/builders/docs/reference/food/search_menu/)

Set `SWIGGY_ACCESS_TOKEN`, `SWIGGY_LATITUDE` and `SWIGGY_LONGITUDE` on the server to enable this path. Use an access token authorized for this deployment and service area. The frontend receives only the search results and source label. Optional external results are read-only. The campus database remains authoritative for campus checkout, packet labels and settlement.

Without authorized credentials or usable upstream results, the adapter filters the current campus menu and explicitly labels its source. A genuine empty upstream result stays empty. Unknown prices and stock remain unknown. The competition demo was validated in campus mode. Credentialed calls against a live Swiggy account require separate verification.

