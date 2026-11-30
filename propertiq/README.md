# Propertiq

Sale and rent listings in Accra, built with the Aurelia Residence design (black and gold glass).
Plain HTML, CSS and JavaScript: no database and no build step.

## Pages
- `/` Properties: For sale, For rent, Townhouses, Apartments, Offices & stores, Coming soon; search; distance from you
- `/properties/<slug>` Property: gallery, amenities, payment plan, floor plans, brochure, location, book a viewing
- `/map` Map: price markers, Hybrid / Satellite / Map views, filters, list, directions
- `/agents` Agents & companies
- `/profile` List with Propertiq (sends the details on WhatsApp or by email)

## Adding or changing a property
Edit `js/data.js`. Each property is one object in `PROPERTIES`. Put its photos, floor plans and
brochure in `media/<slug>/` and point to them from the object (`photos`, `floorplans`, `brochure`).
Prices are `{ amount, currency: "USD" | "GHS", period: "total" | "month" }` or `{ on_request: true }`.
A listing with `coming_soon: true` needs only `slug` and `title`.

## Deploying
A separate Vercel project with this folder (`propertiq`) as its root directory. `vercel.json`
sends `/properties/<slug>` to `property.html` (as `/property`, since clean URLs are on).

The map uses MapLibre GL (BSD-3-Clause, `js/vendor/`), OpenFreeMap tiles and Esri World Imagery.
