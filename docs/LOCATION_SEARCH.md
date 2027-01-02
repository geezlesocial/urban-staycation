# Location-aware destination search

## What the feature does

- Customers can open the destination picker and choose **Use my location or choose on map**.
- The map uses Leaflet and OpenStreetMap tiles, with visible OpenStreetMap attribution.
- Geolocation is requested only after the customer presses **Use my location**. The browser's location prompt remains in control.
- Clicking a map point also looks up its city. The app does not call `watchPosition`, persist coordinates, or write location data to Supabase.
- Coordinates are sent to the configured Photon reverse-geocoding endpoint to obtain a city name. The customer confirms the detected city before the search field changes.
- A detected city that matches a saved destination uses its canonical destination slug. Otherwise the name is preserved in the search URL and the search returns results only if that destination exists in the catalog.
- Typed suggestions continue to come from the app's saved destinations; the public geocoder is not queried on every keystroke.

## Endpoints and configuration

Defaults:

- Tiles: `https://tile.openstreetmap.org/{z}/{x}/{y}.png`
- Reverse geocoder: `https://photon.komoot.io/reverse`

Optional Vite overrides:

- `VITE_MAP_TILE_URL` — a compatible tile URL template, including `{z}`, `{x}`, and `{y}`.
- `VITE_PHOTON_BASE_URL` — the Photon service base URL; the app appends `/reverse`.

These are public service URLs, not credentials. Do not put secret keys in `VITE_*` variables.

## Privacy and production operations

Location is a one-time, customer-initiated lookup. When a lookup runs, the selected coordinates and normal request metadata go to the configured Photon service. Centering the map on that location also causes tile requests that can reveal the approximate area to the configured map tile provider. The application does not persist coordinates. Customers can decline location access and use the saved-destination list instead.

The public Photon demo is intended for very occasional searches and has no availability guarantee. OpenStreetMap's standard tile service is donation-funded, best-effort, and subject to its tile policy. Before production traffic grows, configure a supported OSM-derived tile provider and a geocoder with terms and capacity appropriate for the business, or operate those services independently. Do not prefetch or offer offline downloads from the standard OSM tile endpoint.

Sources: [Photon project and demo-server guidance](https://github.com/komoot/photon), [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/), and [Leaflet quick start](https://leafletjs.com/examples/quick-start/).
