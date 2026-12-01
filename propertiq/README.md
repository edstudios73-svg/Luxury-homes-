# Propertiq

Sale and rent listings in Accra, built with the Aurelia Residence design (black and gold glass).
Plain HTML, CSS and JavaScript: no database and no build step.

## Pages
No navigation, sign-in or agent pages: visitors move from the landing to the homepage, into a property, and onto the map.
- `/` Landing: the Aurelia-style splash with "Slide to explore"
- `/homes` Homepage: each property as a large showcase, a live map preview, and an invitation for owners to list with Propertiq
- `/properties/<slug>` Property: gallery, amenities, payment plan, floor plans, brochure, location, book a viewing
- `/map` Map: full-screen, ride-app style, with swipeable cards and Get directions (route, minutes, distance, arrival time, drive or walk)

Directions use the free OSRM routing services (routing.openstreetmap.de, router.project-osrm.org). Drive times are without traffic.

## Adding or changing a property
Edit `js/data.js`. Each property is one object in `PROPERTIES`. Put its photos, floor plans and
brochure in `media/<slug>/` and point to them from the object (`photos`, `floorplans`, `brochure`).
Prices are `{ amount, currency: "USD" | "GHS", period: "total" | "month" }` or `{ on_request: true }`.
A listing with `coming_soon: true` needs only `slug` and `title`.

## Deploying
A separate Vercel project with this folder (`propertiq`) as its root directory. `vercel.json`
sends `/properties/<slug>` to `property.html` (as `/property`, since clean URLs are on).

The map uses MapLibre GL (BSD-3-Clause, `js/vendor/`), OpenFreeMap tiles and Esri World Imagery.

## Link previews
Each property link shows its own designed card when shared (WhatsApp, Facebook, X, iMessage).
After adding or changing a property, run `node tools/og-cards.mjs` (needs Playwright) to draw its
card into `media/<slug>/og.jpg`, then commit. `tools/build-pages.mjs` runs on every deploy and puts
each property's title, description and card into its own page.
