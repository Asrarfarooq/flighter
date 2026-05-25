# Flighter

Live ADS-B flight display rendered as a simulated LED matrix.

## Run Locally

1. Install dependencies:
   `npm install`
2. Start the dev server:
   `npm run dev`

The app uses the public OpenSky Network states API from the Next.js API route at `/api/flights`. No Gemini API key is required.

## Data And Logos

- Live positions come from OpenSky.
- Route/origin-destination enrichment comes from ADSBDB by callsign when available.
- Airline logos use the MIT-licensed `@steyng/airline-logos` SVG set and are downsampled into the LED matrix in the browser.
