import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";

const OPENSKY_URL = "https://opensky-network.org/api/states/all";
const ADSBDB_CALLSIGN_URL = "https://api.adsbdb.com/v0/callsign";
const SEARCH_RADIUS_KM = 280;
const MAX_FLIGHTS = 14;
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;

type OpenSkyState = [
  string,
  string | null,
  string | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  boolean,
  number | null,
  number | null,
  number | null,
  number[] | null,
  number | null,
  string | null,
  boolean,
  number,
  number | null
];

type AirlineInfo = {
  airline: string;
  logoType: string;
};

type Flight = {
  callsign: string;
  airline: string;
  route: string;
  aircraft: string;
  altitude: number;
  speed: number;
  track: number;
  verticalRate: number;
  distanceKm: number;
  logoType: string;
  logoSvg: string | null;
  bearing: number;
};

type AdsbDbRouteResponse = {
  response?: {
    flightroute?: {
      airline?: {
        name?: string;
        icao?: string;
      };
      origin?: {
        iata_code?: string | null;
        icao_code?: string | null;
      };
      destination?: {
        iata_code?: string | null;
        icao_code?: string | null;
      };
    };
  };
};

const routeCache = new Map<string, { expiresAt: number; route: string; airline?: string; logoType?: string; logoSvg?: string | null }>();
const logoCache = new Map<string, string | null>();

const AIRLINES: Record<string, AirlineInfo> = {
  AAL: { airline: "American Airlines", logoType: "AAL" },
  ACA: { airline: "Air Canada", logoType: "DEFAULT" },
  AFR: { airline: "Air France", logoType: "AFR" },
  ASA: { airline: "Alaska Airlines", logoType: "ASA" },
  BAW: { airline: "British Airways", logoType: "BAW" },
  DAL: { airline: "Delta Air Lines", logoType: "DAL" },
  DLH: { airline: "Lufthansa", logoType: "DLH" },
  EZY: { airline: "easyJet", logoType: "EZY" },
  FFT: { airline: "Frontier Airlines", logoType: "DEFAULT" },
  FDX: { airline: "FedEx Express", logoType: "DEFAULT" },
  JBU: { airline: "JetBlue Airways", logoType: "JBU" },
  KLM: { airline: "KLM Royal Dutch Airlines", logoType: "DEFAULT" },
  NKS: { airline: "Spirit Airlines", logoType: "NKS" },
  QTR: { airline: "Qatar Airways", logoType: "DEFAULT" },
  RYR: { airline: "Ryanair", logoType: "RYR" },
  SIA: { airline: "Singapore Airlines", logoType: "SIA" },
  SWA: { airline: "Southwest Airlines", logoType: "SWA" },
  SWR: { airline: "Swiss International Air Lines", logoType: "SWR" },
  UAE: { airline: "Emirates Airline", logoType: "UAE" },
  UAL: { airline: "United Airlines", logoType: "UAL" },
  UPS: { airline: "UPS Airlines", logoType: "DEFAULT" },
  VIR: { airline: "Virgin Atlantic", logoType: "DEFAULT" },
  WN: { airline: "Southwest Airlines", logoType: "SWA" },
};

const LOGO_IDENTIFIERS: Record<string, string> = {
  AAL: "american-airlines",
  ACA: "air-canada",
  AFR: "air-france",
  ASA: "alaska-airlines",
  BAW: "british-airways",
  DAL: "delta-air-lines",
  DLH: "lufthansa",
  EZY: "easyjet",
  FFT: "frontier-airlines",
  JBU: "jetblue",
  KLM: "klm",
  NKS: "spirit-airlines",
  QTR: "qatar-airways",
  RYR: "ryanair",
  SIA: "singapore-airlines",
  SWA: "southwest-airlines",
  SWR: "swiss",
  TOM: "tui-fly",
  TUI: "tui-fly",
  UAE: "emirates",
  UAL: "united-airlines",
  VIR: "virgin-atlantic",
  WMT: "wizz-air",
  WUK: "wizz-air",
  WZZ: "wizz-air",
  WN: "southwest-airlines",
};

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number) {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const lambda1 = (lon1 * Math.PI) / 180;
  const lambda2 = (lon2 * Math.PI) / 180;
  const y = Math.sin(lambda2 - lambda1) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(lambda2 - lambda1);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

function getCallsignPrefix(callsign: string) {
  const letters = callsign.match(/^[A-Z]{2,3}/)?.[0] ?? "";
  if (letters.length >= 3 && AIRLINES[letters.slice(0, 3)]) {
    return letters.slice(0, 3);
  }
  if (letters.length >= 2 && AIRLINES[letters.slice(0, 2)]) {
    return letters.slice(0, 2);
  }
  return letters.slice(0, 3);
}

function getAircraftLabel(category: number | null) {
  switch (category) {
    case 1:
      return "LIGHT AIRCRAFT";
    case 2:
      return "SMALL AIRCRAFT";
    case 3:
      return "LARGE JET";
    case 4:
      return "HIGH VORTEX JET";
    case 5:
      return "HEAVY JET";
    case 6:
      return "HIGH PERFORMANCE";
    case 7:
      return "ROTORCRAFT";
    default:
      return "ADS-B AIRCRAFT";
  }
}

function slugifyAirlineName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function readLogoAsset(slug: string) {
  const assetDir = join(
    process.cwd(),
    "node_modules",
    "@steyng",
    "airline-logos",
    "dist",
    "assets",
    slug
  );

  for (const filename of ["icon.svg", "logo.svg"]) {
    try {
      return await readFile(join(assetDir, filename), "utf8");
    } catch {
      // Try the next asset variant.
    }
  }

  return null;
}

async function getLogoSvg(identifier?: string | null, airlineName?: string | null) {
  const keys = [identifier, airlineName].filter(Boolean).map((key) => String(key).trim());

  for (const key of keys) {
    const resolvedKey = LOGO_IDENTIFIERS[key.toUpperCase()] || slugifyAirlineName(key);
    const cached = logoCache.get(resolvedKey);
    if (cached !== undefined) return cached;

    const svg = await readLogoAsset(resolvedKey);
    logoCache.set(resolvedKey, svg);
    if (svg) return svg;
  }

  return null;
}

function getAirportCode(airport?: { iata_code?: string | null; icao_code?: string | null }) {
  return airport?.iata_code || airport?.icao_code || "";
}

async function getRouteForCallsign(callsign: string) {
  const key = callsign.trim().toUpperCase();
  if (!key || key === "UNKNOWN") return null;

  const cached = routeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1800);

  try {
    const response = await fetch(`${ADSBDB_CALLSIGN_URL}/${encodeURIComponent(key)}`, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "flighter-live-led/1.0",
      },
      cache: "no-store",
    });
    clearTimeout(timeoutId);

    if (!response.ok) return null;

    const data = (await response.json()) as AdsbDbRouteResponse;
    const flightroute = data.response?.flightroute;
    const origin = getAirportCode(flightroute?.origin);
    const destination = getAirportCode(flightroute?.destination);

    if (!origin || !destination) return null;

    const airlineIcao = flightroute?.airline?.icao?.toUpperCase();
    const airlineInfo = airlineIcao ? AIRLINES[airlineIcao] : undefined;
    const airlineName = flightroute?.airline?.name;
    const cachedRoute = {
      expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
      route: `${origin}-${destination}`,
      airline: airlineName,
      logoType: airlineInfo?.logoType,
      logoSvg: await getLogoSvg(airlineIcao, airlineName),
    };

    routeCache.set(key, cachedRoute);
    return cachedRoute;
  } catch {
    clearTimeout(timeoutId);
    return null;
  }
}

async function enrichRoutes(flights: Flight[]) {
  const enriched = await Promise.all(
    flights.map(async (flight) => {
      const routeInfo = await getRouteForCallsign(flight.callsign);
      if (!routeInfo) {
        return {
          ...flight,
          logoSvg: flight.logoSvg || await getLogoSvg(flight.logoType, flight.airline),
        };
      }

      return {
        ...flight,
        airline: routeInfo.airline || flight.airline,
        route: routeInfo.route,
        logoType: routeInfo.logoType || flight.logoType,
        logoSvg: routeInfo.logoSvg || flight.logoSvg || await getLogoSvg(flight.logoType, flight.airline),
      };
    })
  );

  return enriched;
}

function mapStateToFlight(state: OpenSkyState, observerLat: number, observerLng: number): Flight | null {
  const [
    icao24,
    rawCallsign,
    originCountry,
    ,
    ,
    longitude,
    latitude,
    baroAltitude,
    onGround,
    velocity,
    track,
    verticalRate,
    ,
    geoAltitude,
    ,
    ,
    ,
    category,
  ] = state;

  if (
    onGround ||
    latitude === null ||
    longitude === null ||
    Number.isNaN(latitude) ||
    Number.isNaN(longitude)
  ) {
    return null;
  }

  const callsign = (rawCallsign || icao24 || "UNKNOWN").trim().toUpperCase();
  const prefix = getCallsignPrefix(callsign);
  const airline = AIRLINES[prefix] ?? {
    airline: originCountry ? `${originCountry} traffic` : "Unidentified aircraft",
    logoType: "DEFAULT",
  };
  const altitudeMeters = baroAltitude ?? geoAltitude ?? 0;
  const distanceKm = calculateDistance(observerLat, observerLng, latitude, longitude);

  return {
    callsign,
    airline: airline.airline,
    route: "",
    aircraft: getAircraftLabel(category),
    altitude: Math.max(0, Math.round(altitudeMeters * 3.28084)),
    speed: velocity === null ? 0 : Math.round(velocity * 3.6),
    track: track === null ? 0 : Math.round(track),
    verticalRate: verticalRate === null ? 0 : Math.round(verticalRate * 196.8504),
    distanceKm: Number(distanceKm.toFixed(1)),
    logoType: airline.logoType,
    logoSvg: null,
    bearing: calculateBearing(observerLat, observerLng, latitude, longitude),
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { latitude, longitude } = body;

    if (latitude === undefined || longitude === undefined) {
      return NextResponse.json(
        { success: false, error: "Latitude and longitude are required." },
        { status: 400 }
      );
    }

    const lat = Number(latitude);
    const lng = Number(longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return NextResponse.json(
        { success: false, error: "Latitude and longitude must be valid numbers." },
        { status: 400 }
      );
    }

    const latDelta = SEARCH_RADIUS_KM / 111;
    const lonDelta = SEARCH_RADIUS_KM / Math.max(20, 111 * Math.cos((lat * Math.PI) / 180));
    const params = new URLSearchParams({
      lamin: (lat - latDelta).toFixed(4),
      lomin: (lng - lonDelta).toFixed(4),
      lamax: (lat + latDelta).toFixed(4),
      lomax: (lng + lonDelta).toFixed(4),
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 9000);

    const response = await fetch(`${OPENSKY_URL}?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "flighter-live-led/1.0",
      },
      cache: "no-store",
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      return NextResponse.json(
        {
          success: false,
          error: `OpenSky response status: ${response.status}`,
          flights: [],
          source: "opensky_error",
        },
        { status: response.status }
      );
    }

    const data = (await response.json()) as { states?: OpenSkyState[] };
    const flights = (data.states ?? [])
      .map((state) => mapStateToFlight(state, lat, lng))
      .filter((flight): flight is NonNullable<typeof flight> => flight !== null)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, MAX_FLIGHTS);
    const enrichedFlights = await enrichRoutes(flights);

    return NextResponse.json({
      success: true,
      coords: { latitude: lat, longitude: lng },
      flights: enrichedFlights,
      source: "opensky_live",
      openskyCount: data.states?.length ?? 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Flights API Error:", message);
    return NextResponse.json(
      { success: true, error: message, flights: [], source: "opensky_error" },
      { status: 200 }
    );
  }
}
