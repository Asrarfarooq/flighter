import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";

const OPENSKY_URL = "https://opensky-network.org/api/states/all";
const AIRPLANES_LIVE_POINT_URL = "https://api.airplanes.live/v2/point";
const ADSB_LOL_POINT_URL = "https://api.adsb.lol/v2/point";
const ADSB_LOL_AIRPORT_URL = "https://api.adsb.lol/api/0/airport";
const ADSBDB_CALLSIGN_URL = "https://api.adsbdb.com/v0/callsign";
const HEXDB_ROUTE_URL = "https://hexdb.io/api/v1/route/icao";
const SEARCH_RADIUS_KM = 400;
const SEARCH_RADIUS_NM = 216;
const MAX_FLIGHTS = 14;
const MAX_CANDIDATE_FLIGHTS = 40;
const MIN_NEAREST_FLIGHTS = 6;
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const ROUTE_MISS_CACHE_TTL_MS = 10 * 60 * 1000;

type DisplayMode = "balanced" | "commercial" | "near" | "routes";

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

type ReadsbAircraft = {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
  alt_baro?: number | "ground" | null;
  alt_geom?: number | null;
  gs?: number | null;
  track?: number | null;
  baro_rate?: number | null;
  geom_rate?: number | null;
  lat?: number | null;
  lon?: number | null;
  dst?: number | null;
  dir?: number | null;
};

type ReadsbResponse = {
  ac?: ReadsbAircraft[];
};

type Flight = {
  callsign: string;
  airline: string;
  route: string;
  aircraft: string;
  latitude: number;
  longitude: number;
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
        latitude?: number | null;
        longitude?: number | null;
      };
      destination?: {
        iata_code?: string | null;
        icao_code?: string | null;
        latitude?: number | null;
        longitude?: number | null;
      };
    };
  };
};

type HexDbRouteResponse = {
  flight?: string;
  route?: string;
  status?: string;
  error?: string;
};

type AirportLookupResponse = {
  iata?: string | null;
  icao?: string | null;
  lat?: number | null;
  lon?: number | null;
};

type RoutePoint = {
  code: string;
  latitude: number;
  longitude: number;
};

type CachedRoute = {
  expiresAt: number;
  route: string;
  airline?: string;
  logoType?: string;
  logoSvg?: string | null;
  points?: RoutePoint[];
  source?: "adsbdb" | "hexdb";
};

const routeCache = new Map<string, CachedRoute>();
const routeMissCache = new Map<string, number>();
const logoCache = new Map<string, string | null>();
const airportCache = new Map<string, RoutePoint | null>();

const EXTRA_LOGO_FILENAMES: Record<string, string> = {
  "allegiant-air": "allegiant-air.svg",
  vivaaerobus: "vivaaerobus.svg",
};

const AIRLINES: Record<string, AirlineInfo> = {
  AAL: { airline: "American Airlines", logoType: "AAL" },
  ACA: { airline: "Air Canada", logoType: "DEFAULT" },
  AFR: { airline: "Air France", logoType: "AFR" },
  AAY: { airline: "Allegiant Air", logoType: "AAY" },
  ASA: { airline: "Alaska Airlines", logoType: "ASA" },
  ASH: { airline: "United Express", logoType: "UAL" },
  BAW: { airline: "British Airways", logoType: "BAW" },
  CFS: { airline: "Contour Airlines", logoType: "DEFAULT" },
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
  SKW: { airline: "United Express", logoType: "UAL" },
  UAE: { airline: "Emirates Airline", logoType: "UAE" },
  UAL: { airline: "United Airlines", logoType: "UAL" },
  UPS: { airline: "UPS Airlines", logoType: "DEFAULT" },
  VIR: { airline: "Virgin Atlantic", logoType: "DEFAULT" },
  VIV: { airline: "VivaAerobus", logoType: "VIV" },
  VOI: { airline: "Volaris", logoType: "DEFAULT" },
  WN: { airline: "Southwest Airlines", logoType: "SWA" },
};

const LOGO_IDENTIFIERS: Record<string, string> = {
  AAL: "american-airlines",
  ACA: "air-canada",
  AFR: "air-france",
  AAY: "allegiant-air",
  ASA: "alaska-airlines",
  BAW: "british-airways",
  CFS: "contour-airlines",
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
  VIV: "vivaaerobus",
  VOI: "volaris",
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

function toRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}

function getPointCoords(point?: { latitude?: number | null; longitude?: number | null }) {
  if (
    point?.latitude === null ||
    point?.longitude === null ||
    point?.latitude === undefined ||
    point?.longitude === undefined ||
    !Number.isFinite(point.latitude) ||
    !Number.isFinite(point.longitude)
  ) {
    return undefined;
  }

  return { latitude: point.latitude, longitude: point.longitude };
}

function getRoutePointsDistanceKm(
  point: { latitude: number; longitude: number },
  routePoints?: RoutePoint[]
) {
  if (!routePoints || routePoints.length < 2) return 0;

  let shortestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < routePoints.length - 1; i++) {
    shortestDistance = Math.min(
      shortestDistance,
      distanceFromRouteKm(point, routePoints[i], routePoints[i + 1])
    );
  }

  return Number.isFinite(shortestDistance) ? shortestDistance : 0;
}

function distanceFromRouteKm(
  point: { latitude: number; longitude: number },
  start?: { latitude: number; longitude: number },
  end?: { latitude: number; longitude: number }
) {
  if (!start || !end) return 0;

  const earthRadiusKm = 6371;
  const segmentDistance = calculateDistance(start.latitude, start.longitude, end.latitude, end.longitude);
  if (segmentDistance < 1) {
    return calculateDistance(point.latitude, point.longitude, start.latitude, start.longitude);
  }

  const d13 = calculateDistance(start.latitude, start.longitude, point.latitude, point.longitude) / earthRadiusKm;
  const theta13 = toRadians(calculateBearing(start.latitude, start.longitude, point.latitude, point.longitude));
  const theta12 = toRadians(calculateBearing(start.latitude, start.longitude, end.latitude, end.longitude));
  const crossTrack = Math.asin(Math.sin(d13) * Math.sin(theta13 - theta12)) * earthRadiusKm;
  const alongTrack =
    Math.acos(Math.min(1, Math.max(-1, Math.cos(d13) / Math.cos(crossTrack / earthRadiusKm)))) *
    earthRadiusKm;

  if (Number.isFinite(alongTrack) && alongTrack >= 0 && alongTrack <= segmentDistance) {
    return Math.abs(crossTrack);
  }

  return Math.min(
    calculateDistance(point.latitude, point.longitude, start.latitude, start.longitude),
    calculateDistance(point.latitude, point.longitude, end.latitude, end.longitude)
  );
}

function isRoutePlausible(flight: Flight, routeInfo: CachedRoute) {
  const offRouteKm = getRoutePointsDistanceKm(
    { latitude: flight.latitude, longitude: flight.longitude },
    routeInfo.points
  );

  return offRouteKm <= 450;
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

function shouldLookupRoute(callsign: string) {
  const normalized = callsign.trim().toUpperCase();
  const prefix = getCallsignPrefix(normalized);

  return Boolean(AIRLINES[prefix] && /\d/.test(normalized) && !/^N[0-9]/.test(normalized));
}

function isCommercialFlight(flight: Flight) {
  return shouldLookupRoute(flight.callsign);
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

function getReadsbAircraftLabel(aircraft: ReadsbAircraft) {
  const parts = [aircraft.t, aircraft.desc]
    .filter((part): part is string => Boolean(part && part.trim()))
    .map((part) => part.trim().toUpperCase());

  if (parts.length > 0) {
    return parts.join(" ");
  }

  return aircraft.r ? aircraft.r.trim().toUpperCase() : "ADS-B AIRCRAFT";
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
  const extraFilename = EXTRA_LOGO_FILENAMES[slug];
  if (extraFilename) {
    try {
      return await readFile(join(process.cwd(), "assets", "airline-logos-extra", extraFilename), "utf8");
    } catch {
      // Fall through to the package asset set.
    }
  }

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

function getAdsbDbRoutePoint(
  code: string,
  point?: { latitude?: number | null; longitude?: number | null }
) {
  const coords = getPointCoords(point);
  if (!coords) return undefined;

  return {
    code,
    latitude: coords.latitude,
    longitude: coords.longitude,
  };
}

function getRouteDisplayCode(code: string) {
  const normalized = code.trim().toUpperCase();

  if (/^K[A-Z0-9]{3}$/.test(normalized)) return normalized.slice(1);
  return normalized;
}

function isCachedRouteMiss(key: string) {
  const expiresAt = routeMissCache.get(key);
  if (!expiresAt) return false;
  if (expiresAt > Date.now()) return true;

  routeMissCache.delete(key);
  return false;
}

function cacheRouteMiss(key: string) {
  routeMissCache.set(key, Date.now() + ROUTE_MISS_CACHE_TTL_MS);
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "flighter-live-led/1.0",
      },
      cache: "no-store",
    });
    clearTimeout(timeoutId);

    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    clearTimeout(timeoutId);
    return null;
  }
}

async function getAirportRoutePoint(code: string) {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;

  const cached = airportCache.get(normalized);
  if (cached !== undefined) return cached;

  const data = await fetchJsonWithTimeout<AirportLookupResponse>(
    `${ADSB_LOL_AIRPORT_URL}/${encodeURIComponent(normalized)}`,
    1600
  );
  const lat = data?.lat;
  const lon = data?.lon;

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    airportCache.set(normalized, null);
    return null;
  }

  const point = {
    code: data?.iata?.trim().toUpperCase() || getRouteDisplayCode(data?.icao || normalized),
    latitude: Number(lat),
    longitude: Number(lon),
  };

  airportCache.set(normalized, point);
  return point;
}

async function getAirportRoutePoints(route: string) {
  const rawCodes = route
    .split("-")
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);

  if (rawCodes.length < 2) return null;

  const points = await Promise.all(rawCodes.map((code) => getAirportRoutePoint(code)));
  if (points.some((point) => point === null)) return null;

  return points as RoutePoint[];
}

async function getAdsbDbRouteForCallsign(callsign: string) {
  const key = callsign.trim().toUpperCase();
  if (!key || key === "UNKNOWN") return null;

  const cacheKey = `adsbdb:${key}`;
  if (isCachedRouteMiss(cacheKey)) return null;

  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const data = await fetchJsonWithTimeout<AdsbDbRouteResponse>(
    `${ADSBDB_CALLSIGN_URL}/${encodeURIComponent(key)}`,
    1800
  );
  const flightroute = data?.response?.flightroute;
  const origin = getAirportCode(flightroute?.origin);
  const destination = getAirportCode(flightroute?.destination);

  if (!origin || !destination) {
    cacheRouteMiss(cacheKey);
    return null;
  }

  const airlineIcao = flightroute?.airline?.icao?.toUpperCase();
  const airlineInfo = airlineIcao ? AIRLINES[airlineIcao] : undefined;
  const airlineName = flightroute?.airline?.name;
  const points = [
    getAdsbDbRoutePoint(origin, flightroute?.origin),
    getAdsbDbRoutePoint(destination, flightroute?.destination),
  ].filter((point): point is RoutePoint => Boolean(point));
  const cachedRoute: CachedRoute = {
    expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
    route: `${origin}-${destination}`,
    airline: airlineName,
    logoType: airlineInfo?.logoType,
    logoSvg: await getLogoSvg(airlineIcao, airlineName),
    points,
    source: "adsbdb" as const,
  };

  routeCache.set(cacheKey, cachedRoute);
  return cachedRoute;
}

async function getHexDbRouteForCallsign(callsign: string) {
  const key = callsign.trim().toUpperCase();
  if (!key || key === "UNKNOWN") return null;

  const cacheKey = `hexdb:${key}`;
  if (isCachedRouteMiss(cacheKey)) return null;

  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const data = await fetchJsonWithTimeout<HexDbRouteResponse>(
    `${HEXDB_ROUTE_URL}/${encodeURIComponent(key)}`,
    1800
  );
  const route = data?.route?.trim().toUpperCase();

  if (!route || data?.status === "404") {
    cacheRouteMiss(cacheKey);
    return null;
  }

  const points = await getAirportRoutePoints(route);
  if (!points) {
    cacheRouteMiss(cacheKey);
    return null;
  }

  if (points.length >= 3 && points[0].code === points[points.length - 1].code) {
    cacheRouteMiss(cacheKey);
    return null;
  }

  const cachedRoute: CachedRoute = {
    expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
    route: points.map((point) => point.code).join("-"),
    points,
    source: "hexdb" as const,
  };

  routeCache.set(cacheKey, cachedRoute);
  return cachedRoute;
}

async function getRouteForFlight(flight: Flight) {
  if (!shouldLookupRoute(flight.callsign)) return null;

  const adsbDbRoute = await getAdsbDbRouteForCallsign(flight.callsign);
  if (adsbDbRoute && isRoutePlausible(flight, adsbDbRoute)) {
    return adsbDbRoute;
  }

  const hexDbRoute = await getHexDbRouteForCallsign(flight.callsign);
  if (hexDbRoute && isRoutePlausible(flight, hexDbRoute)) {
    return hexDbRoute;
  }

  return null;
}

async function enrichRoutes(flights: Flight[]) {
  const enriched = await Promise.all(
    flights.map(async (flight) => {
      const routeInfo = await getRouteForFlight(flight);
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

function selectDisplayFlights(flights: Flight[], mode: DisplayMode) {
  if (mode === "near") {
    return flights.slice(0, MAX_FLIGHTS);
  }

  if (mode === "commercial") {
    const commercialFlights = flights.filter(isCommercialFlight);
    return (commercialFlights.length > 0 ? commercialFlights : flights).slice(0, MAX_FLIGHTS);
  }

  if (mode === "routes") {
    const selected = new Map<string, Flight>();
    const routeFlights = flights.filter((flight) => flight.route);
    const commercialFlights = flights.filter(isCommercialFlight);

    for (const flight of [...routeFlights, ...commercialFlights, ...flights]) {
      if (selected.size >= MAX_FLIGHTS) break;
      selected.set(getFlightIdentityKey(flight), flight);
    }

    return Array.from(selected.values());
  }

  const nearest = flights.slice(0, Math.min(MIN_NEAREST_FLIGHTS, flights.length));
  const selected = new Map(nearest.map((flight) => [getFlightIdentityKey(flight), flight]));

  for (const flight of flights) {
    if (selected.size >= MAX_FLIGHTS) break;
    const key = getFlightIdentityKey(flight);
    if (flight.route && !selected.has(key)) {
      selected.set(key, flight);
    }
  }

  for (const flight of flights) {
    if (selected.size >= MAX_FLIGHTS) break;
    const key = getFlightIdentityKey(flight);
    if (shouldLookupRoute(flight.callsign) && !selected.has(key)) {
      selected.set(key, flight);
    }
  }

  for (const flight of flights) {
    if (selected.size >= MAX_FLIGHTS) break;
    const key = getFlightIdentityKey(flight);
    if (!selected.has(key)) {
      selected.set(key, flight);
    }
  }

  return Array.from(selected.values());
}

function getFlightIdentityKey(flight: Flight) {
  return flight.callsign || `${flight.latitude.toFixed(3)},${flight.longitude.toFixed(3)}`;
}

function normalizeDisplayMode(value: unknown): DisplayMode {
  const mode = String(value || "").trim().toLowerCase();

  if (mode === "commercial" || mode === "near" || mode === "routes") {
    return mode;
  }

  return "balanced";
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
    latitude,
    longitude,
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

function mapReadsbAircraftToFlight(
  aircraft: ReadsbAircraft,
  observerLat: number,
  observerLng: number
): Flight | null {
  const latitude = aircraft.lat;
  const longitude = aircraft.lon;

  if (
    latitude === null ||
    longitude === null ||
    latitude === undefined ||
    longitude === undefined ||
    Number.isNaN(latitude) ||
    Number.isNaN(longitude) ||
    aircraft.alt_baro === "ground"
  ) {
    return null;
  }

  const callsign = (aircraft.flight || aircraft.hex || "UNKNOWN").trim().toUpperCase();
  const prefix = getCallsignPrefix(callsign);
  const airline = AIRLINES[prefix] ?? {
    airline: aircraft.ownOp?.trim() || "Unidentified aircraft",
    logoType: "DEFAULT",
  };
  const distanceKm =
    typeof aircraft.dst === "number"
      ? aircraft.dst * 1.852
      : calculateDistance(observerLat, observerLng, latitude, longitude);
  const altitude =
    typeof aircraft.alt_baro === "number"
      ? aircraft.alt_baro
      : typeof aircraft.alt_geom === "number"
        ? aircraft.alt_geom
        : 0;
  const verticalRate =
    typeof aircraft.baro_rate === "number"
      ? aircraft.baro_rate
      : typeof aircraft.geom_rate === "number"
        ? aircraft.geom_rate
        : 0;

  return {
    callsign,
    airline: airline.airline,
    route: "",
    aircraft: getReadsbAircraftLabel(aircraft),
    latitude,
    longitude,
    altitude: Math.max(0, Math.round(altitude)),
    speed: typeof aircraft.gs === "number" ? Math.round(aircraft.gs * 1.852) : 0,
    track: typeof aircraft.track === "number" ? Math.round(aircraft.track) : 0,
    verticalRate: Math.round(verticalRate),
    distanceKm: Number(distanceKm.toFixed(1)),
    logoType: airline.logoType,
    logoSvg: null,
    bearing:
      typeof aircraft.dir === "number"
        ? Math.round(aircraft.dir)
        : calculateBearing(observerLat, observerLng, latitude, longitude),
  };
}

async function fetchReadsbFlights(
  providerName: "airplanes_live" | "adsb_lol",
  baseUrl: string,
  lat: number,
  lng: number
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6500);

  try {
    const response = await fetch(
      `${baseUrl}/${lat.toFixed(4)}/${lng.toFixed(4)}/${SEARCH_RADIUS_NM}`,
      {
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "flighter-live-led/1.0",
        },
        cache: "no-store",
      }
    );
    clearTimeout(timeoutId);

    if (!response.ok) {
      return { flights: [], source: `${providerName}_error`, rawCount: 0 };
    }

    const data = (await response.json()) as ReadsbResponse;
    const flights = (data.ac ?? [])
      .map((aircraft) => mapReadsbAircraftToFlight(aircraft, lat, lng))
      .filter((flight): flight is Flight => flight !== null)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, MAX_CANDIDATE_FLIGHTS);

    return {
      flights,
      source: providerName,
      rawCount: data.ac?.length ?? 0,
    };
  } catch {
    clearTimeout(timeoutId);
    return { flights: [], source: `${providerName}_error`, rawCount: 0 };
  }
}

async function fetchOpenSkyFlights(lat: number, lng: number) {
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

  try {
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
      return {
        flights: [],
        source: "opensky_error",
        rawCount: 0,
        error: `OpenSky response status: ${response.status}`,
      };
    }

    const data = (await response.json()) as { states?: OpenSkyState[] };
    const flights = (data.states ?? [])
      .map((state) => mapStateToFlight(state, lat, lng))
      .filter((flight): flight is NonNullable<typeof flight> => flight !== null)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, MAX_CANDIDATE_FLIGHTS);

    return {
      flights,
      source: "opensky_live",
      rawCount: data.states?.length ?? 0,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    const message = error instanceof Error ? error.message : String(error);
    return { flights: [], source: "opensky_error", rawCount: 0, error: message };
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { latitude, longitude } = body;
    const mode = normalizeDisplayMode(body.mode);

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

    const attempts = [];
    const providers = [
      () => fetchReadsbFlights("airplanes_live", AIRPLANES_LIVE_POINT_URL, lat, lng),
      () => fetchReadsbFlights("adsb_lol", ADSB_LOL_POINT_URL, lat, lng),
      () => fetchOpenSkyFlights(lat, lng),
    ];

    for (const provider of providers) {
      const attempt = await provider();
      attempts.push(attempt);
      if (attempt.flights.length > 0) break;
    }

    const bestAttempt = attempts[attempts.length - 1];
    const enrichedCandidates = await enrichRoutes(bestAttempt.flights);
    const enrichedFlights = selectDisplayFlights(enrichedCandidates, mode);
    const routeCount = enrichedFlights.filter((flight) => flight.route).length;
    const commercialCount = enrichedFlights.filter(isCommercialFlight).length;

    return NextResponse.json({
      success: true,
      coords: { latitude: lat, longitude: lng },
      flights: enrichedFlights,
      source: bestAttempt.source,
      rawCount: bestAttempt.rawCount,
      mode,
      candidateCount: enrichedCandidates.length,
      routeCount,
      commercialCount,
      providers: attempts.map((attempt) => ({
        source: attempt.source,
        count: attempt.flights.length,
        rawCount: attempt.rawCount,
      })),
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
