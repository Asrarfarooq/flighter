# Flighter

Live ADS-B flight display rendered as a simulated LED matrix.

## Run Locally

1. Install dependencies:
   `npm install`
2. Start the dev server:
   `npm run dev`

The app uses public ADS-B feeds from the Next.js API route at `/api/flights`. No Gemini API key is required.

## Data And Logos

- Live positions come from Airplanes.live first, ADSB.lol second, and OpenSky as the final fallback.
- Route/origin-destination enrichment comes from ADSBDB by callsign when available.
- Route labels are filtered against the live aircraft position so stale reused callsigns are less likely to show bogus routes.
- Airline logos use the MIT-licensed `@steyng/airline-logos` SVG set, plus local Wikimedia Commons SVG fallbacks for missing brands such as Allegiant Air and VivaAerobus. Logos are downsampled into the LED matrix in the browser.
