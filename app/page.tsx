"use client";

import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { 
  PIXEL_FONT, 
  LAUNCHER_LOGOS 
} from "@/lib/pixelfont";

interface Flight {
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
}

type DisplayMode = "balanced" | "commercial" | "near" | "routes";

interface FlightApiMeta {
  source: string;
  rawCount: number;
  routeCount: number;
  commercialCount: number;
  candidateCount: number;
  mode: DisplayMode;
  providers: Array<{ source: string; count: number; rawCount: number }>;
}

interface UrlOptions {
  mode: DisplayMode;
  debug: boolean;
}

const DEFAULT_COORDS = { latitude: 30.2672, longitude: -97.7431 };

// LED grid configuration
const COLS = 128;
const ROWS = 64;
const LOGO_COLS = 42;
const LOGO_ROWS = 36;
const LOGO_X = 1;
const LOGO_Y = 0;
const TEXT_X = 46;
const TEXT_WIDTH = COLS - TEXT_X;
const HELP_HITBOX = { x: 124, y: 60, width: 3, height: 4 };
const HELP_PANEL = { x: 25, y: 11, width: 78, height: 42 };
const HELP_PAGES = [
  { command: "NEAR", value: "=1", label: "CLOSEST" },
  { command: "ROUTES", value: "=1", label: "ROUTED" },
  { command: "COM", value: "=1", label: "AIRLINE" },
  { command: "DEBUG", value: "=1", label: "DIAG" },
  { command: "LAT", value: "+LON", label: "PIN" },
];

const LED_COLORS: Record<number, { fill: string; glow: string; core: string }> = {
  1: { fill: "#E61C1C", glow: "rgba(230, 28, 28, 0.75)", core: "#FFFFFF" },
  2: { fill: "#FFFFFF", glow: "rgba(255, 255, 255, 0.75)", core: "#FFFFFF" },
  3: { fill: "#2563EB", glow: "rgba(37, 99, 235, 0.75)", core: "#DBEAFE" },
  4: { fill: "#FACC15", glow: "rgba(250, 204, 21, 0.75)", core: "#FEF9C3" },
  5: { fill: "#F97316", glow: "rgba(249, 115, 22, 0.75)", core: "#FFEDD5" },
  6: { fill: "#22C55E", glow: "rgba(34, 197, 94, 0.75)", core: "#DCFCE7" },
};

const LED_PALETTE = [
  { index: 1, r: 230, g: 28, b: 28 },
  { index: 2, r: 255, g: 255, b: 255 },
  { index: 3, r: 37, g: 99, b: 235 },
  { index: 4, r: 250, g: 204, b: 21 },
  { index: 5, r: 249, g: 115, b: 22 },
  { index: 6, r: 34, g: 197, b: 94 },
];

// Static Canvas Drawing Helpers declared outside Component to guarantee they are 100% pure
function drawChar(grid: number[][], char: string, x: number, y: number, scale: number, colorIndex: number) {
  const glyph = PIXEL_FONT[char.toUpperCase()] || PIXEL_FONT[" "];
  for (let r = 0; r < 7; r++) {
    const rowStr = glyph[r] || "00000";
    for (let c = 0; c < 5; c++) {
      if (rowStr[c] === "1") {
        const px = x + c * scale;
        const py = y + r * scale;
        // Apply scaling multipliers
        for (let sx = 0; sx < scale; sx++) {
          for (let sy = 0; sy < scale; sy++) {
            const tx = px + sx;
            const ty = py + sy;
            if (tx >= 0 && tx < COLS && ty >= 0 && ty < ROWS) {
              grid[ty][tx] = colorIndex;
            }
          }
        }
      }
    }
  }
}

function drawString(grid: number[][], str: string, x: number, y: number, scale: number, colorIndex: number) {
  let currX = x;
  for (let i = 0; i < str.length; i++) {
    drawChar(grid, str[i], currX, y, scale, colorIndex);
    currX += (5 + 1) * scale; // Glyphs are 5 columns + 1 col spacing
  }
}

function getStringWidth(str: string, scale: number) {
  return str.length === 0 ? 0 : str.length * (6 * scale) - scale;
}

function drawCenteredString(
  grid: number[][],
  str: string,
  centerX: number,
  y: number,
  scale: number,
  colorIndex: number
) {
  const x = Math.round(centerX - getStringWidth(str, scale) / 2);
  drawString(grid, str, x, y, scale, colorIndex);
}

function drawScrollString(
  grid: number[][],
  str: string,
  x: number,
  y: number,
  width: number,
  scale: number,
  colorIndex: number,
  speedMs: number = 220
) {
  const charWidth = (5 + 1) * scale;
  const totalStrWidth = str.length * charWidth;
  
  if (totalStrWidth <= width) {
    drawString(grid, str, x, y, scale, colorIndex);
    return;
  }
  
  const totalScrollRange = totalStrWidth - width + charWidth;
  const timeStep = Math.floor(Date.now() / speedMs);
  const offset = timeStep % (totalScrollRange + 15);
  const currOffset = offset > totalScrollRange ? 0 : offset;
  
  const tempGrid = Array.from({ length: 7 * scale }, () => Array(totalStrWidth).fill(0));
  for (let i = 0; i < str.length; i++) {
    const glyph = PIXEL_FONT[str[i].toUpperCase()] || PIXEL_FONT[" "];
    const tx = i * charWidth;
    for (let r = 0; r < 7; r++) {
      const rowStr = glyph[r] || "00000";
      for (let c = 0; c < 5; c++) {
        if (rowStr[c] === "1") {
          for (let sx = 0; sx < scale; sx++) {
            for (let sy = 0; sy < scale; sy++) {
              const px = tx + c * scale + sx;
              const py = r * scale + sy;
              if (px >= 0 && px < totalStrWidth && py >= 0 && py < 7 * scale) {
                tempGrid[py][px] = colorIndex;
              }
            }
          }
        }
      }
    }
  }
  
  for (let r = 0; r < 7 * scale; r++) {
    for (let c = 0; c < width; c++) {
      const srcC = c + currOffset;
      if (srcC >= 0 && srcC < totalStrWidth) {
        const val = tempGrid[r][srcC];
        const destX = x + c;
        const destY = y + r;
        if (destX >= 0 && destX < COLS && destY >= 0 && destY < ROWS) {
          if (val > 0) {
            grid[destY][destX] = val;
          }
        }
      }
    }
  }
}

function drawLogoMatrix(grid: number[][], matrix: number[][]) {
  for (let r = 0; r < LOGO_ROWS; r++) {
    for (let c = 0; c < LOGO_COLS; c++) {
      const val = matrix[r]?.[c] || 0;
      if (val > 0) {
        const x = LOGO_X + c;
        const y = LOGO_Y + r;
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) {
          grid[y][x] = val;
        }
      }
    }
  }
}

function drawFallbackLogo(grid: number[][], logoType: string) {
  const logo = LAUNCHER_LOGOS[logoType] || LAUNCHER_LOGOS["DEFAULT"];
  const logoX = 4;
  const logoY = 3;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 12; c++) {
      const val = logo[r][c];
      if (val > 0) {
        for (let sy = 0; sy < 3; sy++) {
          for (let sx = 0; sx < 3; sx++) {
            grid[logoY + r * 3 + sy][logoX + c * 3 + sx] = val;
          }
        }
      }
    }
  }
}

function quantizeLedColor(r: number, g: number, b: number, a: number) {
  if (a < 64 || (r + g + b) / 3 < 32) return 0;

  let best = LED_PALETTE[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const color of LED_PALETTE) {
    const distance =
      (r - color.r) * (r - color.r) +
      (g - color.g) * (g - color.g) +
      (b - color.b) * (b - color.b);
    if (distance < bestDistance) {
      best = color;
      bestDistance = distance;
    }
  }

  return best.index;
}

function toMiles(km: number) {
  return km * 0.621371;
}

function toMph(kph: number) {
  return kph * 0.621371;
}

function parseUrlOptions(): UrlOptions {
  if (typeof window === "undefined") {
    return { mode: "balanced", debug: false };
  }

  const params = new URLSearchParams(window.location.search);
  const rawMode = (params.get("mode") || "").trim().toLowerCase();
  let mode: DisplayMode = "balanced";

  if (rawMode === "commercial" || params.get("commercial") === "1" || params.get("com") === "1") {
    mode = "commercial";
  } else if (rawMode === "near" || params.get("near") === "1") {
    mode = "near";
  } else if (rawMode === "routes" || params.get("routes") === "1") {
    mode = "routes";
  }

  return {
    mode,
    debug: params.get("debug") === "1",
  };
}

function clearGridRect(grid: number[][], x: number, y: number, width: number, height: number) {
  for (let row = y; row < y + height; row++) {
    for (let col = x; col < x + width; col++) {
      if (row >= 0 && row < ROWS && col >= 0 && col < COLS) {
        grid[row][col] = 0;
      }
    }
  }
}

function drawGridBorder(grid: number[][], x: number, y: number, width: number, height: number, colorIndex: number) {
  for (let col = x; col < x + width; col++) {
    if (col >= 0 && col < COLS) {
      if (y >= 0 && y < ROWS) grid[y][col] = colorIndex;
      const bottom = y + height - 1;
      if (bottom >= 0 && bottom < ROWS) grid[bottom][col] = colorIndex;
    }
  }

  for (let row = y; row < y + height; row++) {
    if (row >= 0 && row < ROWS) {
      if (x >= 0 && x < COLS) grid[row][x] = colorIndex;
      const right = x + width - 1;
      if (right >= 0 && right < COLS) grid[row][right] = colorIndex;
    }
  }
}

function drawHelpIcon(grid: number[][], active: boolean) {
  const x = HELP_HITBOX.x;
  const y = HELP_HITBOX.y;
  const color = active ? 4 : 2;
  const glyph = [
    "010",
    "000",
    "010",
    "010",
  ];

  clearGridRect(grid, x - 1, y - 1, HELP_HITBOX.width + 2, HELP_HITBOX.height + 2);

  for (let row = 0; row < glyph.length; row++) {
    for (let col = 0; col < glyph[row].length; col++) {
      if (glyph[row][col] === "1") {
        grid[y + row][x + col] = color;
      }
    }
  }
}

function drawHelpOverlay(grid: number[][]) {
  clearGridRect(grid, HELP_PANEL.x - 2, HELP_PANEL.y - 2, HELP_PANEL.width + 4, HELP_PANEL.height + 4);
  drawGridBorder(grid, HELP_PANEL.x, HELP_PANEL.y, HELP_PANEL.width, HELP_PANEL.height, 4);

  const page = HELP_PAGES[Math.floor(Date.now() / 2600) % HELP_PAGES.length];
  const centerX = HELP_PANEL.x + HELP_PANEL.width / 2;

  drawCenteredString(grid, "URL", centerX, HELP_PANEL.y + 4, 1, 4);
  drawCenteredString(grid, page.command, centerX, HELP_PANEL.y + 14, 1, 2);
  drawCenteredString(grid, page.value, centerX, HELP_PANEL.y + 24, 1, 2);
  drawCenteredString(grid, page.label, centerX, HELP_PANEL.y + 34, 1, 2);
}

function isHelpGridPoint(x: number, y: number) {
  return (
    x >= HELP_HITBOX.x &&
    x < HELP_HITBOX.x + HELP_HITBOX.width &&
    y >= HELP_HITBOX.y &&
    y < HELP_HITBOX.y + HELP_HITBOX.height
  );
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const logoMatrixCacheRef = useRef<Map<string, number[][]>>(new Map());

  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(DEFAULT_COORDS);

  const [flights, setFlights] = useState<Flight[]>([]);
  const [loadingFlights, setLoadingFlights] = useState<boolean>(true);
  const [activeFlightIndex, setActiveFlightIndex] = useState<number>(0);
  const [screenTimeRemaining, setScreenTimeRemaining] = useState<number>(100);
  const [showHelp, setShowHelp] = useState<boolean>(false);
  const [urlOptions, setUrlOptions] = useState<UrlOptions>({ mode: "balanced", debug: false });
  const [apiMeta, setApiMeta] = useState<FlightApiMeta | null>(null);

  const lastStateChangeRef = useRef<number>(0);

  useEffect(() => {
    lastStateChangeRef.current = Date.now();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setUrlOptions(parseUrlOptions());
    }, 0);

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    let cancelled = false;
    const pendingUrls: string[] = [];

    for (const flight of flights) {
      if (!flight.logoSvg || logoMatrixCacheRef.current.has(flight.logoSvg)) continue;

      const image = new Image();
      const blob = new Blob([flight.logoSvg], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      pendingUrls.push(url);

      image.onload = () => {
        if (cancelled) return;

        const canvas = document.createElement("canvas");
        canvas.width = LOGO_COLS;
        canvas.height = LOGO_ROWS;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;

        const naturalW = image.naturalWidth || LOGO_COLS;
        const naturalH = image.naturalHeight || LOGO_ROWS;
        const scale = Math.min((LOGO_COLS - 2) / naturalW, (LOGO_ROWS - 2) / naturalH);
        const drawW = Math.max(1, naturalW * scale);
        const drawH = Math.max(1, naturalH * scale);
        const drawX = (LOGO_COLS - drawW) / 2;
        const drawY = (LOGO_ROWS - drawH) / 2;

        ctx.clearRect(0, 0, LOGO_COLS, LOGO_ROWS);
        ctx.drawImage(image, drawX, drawY, drawW, drawH);

        const data = ctx.getImageData(0, 0, LOGO_COLS, LOGO_ROWS).data;
        const matrix = Array.from({ length: LOGO_ROWS }, () => Array(LOGO_COLS).fill(0));

        for (let y = 0; y < LOGO_ROWS; y++) {
          for (let x = 0; x < LOGO_COLS; x++) {
            const offset = (y * LOGO_COLS + x) * 4;
            matrix[y][x] = quantizeLedColor(
              data[offset],
              data[offset + 1],
              data[offset + 2],
              data[offset + 3]
            );
          }
        }

        logoMatrixCacheRef.current.set(flight.logoSvg!, matrix);
      };

      image.onerror = () => {
        logoMatrixCacheRef.current.delete(flight.logoSvg!);
      };
      image.src = url;
    }

    return () => {
      cancelled = true;
      for (const url of pendingUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [flights]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;

    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      .catch(() => undefined);

    if ("caches" in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => undefined);
    }
  }, []);

  // Fetch flight data based on coordinates
  const fetchFlights = useCallback(async () => {
    if (!coords) return;
    setLoadingFlights(true);
    try {
      let fetchUrl = "/api/flights";
      if (typeof window !== "undefined" && window.location) {
        try {
          if (window.location.protocol && window.location.protocol.startsWith("http")) {
            fetchUrl = `${window.location.protocol}//${window.location.host}/api/flights`;
          } else if (window.location.href) {
            fetchUrl = new URL("/api/flights", window.location.href).href;
          }
        } catch (urlErr) {
          console.warn("Could not parse absolute API URL, using default relative path:", urlErr);
        }
      }

      const res = await fetch(fetchUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latitude: coords.latitude,
          longitude: coords.longitude,
          mode: urlOptions.mode,
        }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.flights)) {
        setApiMeta({
          source: String(data.source || "unknown"),
          rawCount: Number(data.rawCount || 0),
          routeCount: Number(data.routeCount || 0),
          commercialCount: Number(data.commercialCount || 0),
          candidateCount: Number(data.candidateCount || 0),
          mode: data.mode || urlOptions.mode,
          providers: Array.isArray(data.providers) ? data.providers : [],
        });
        if (data.flights.length > 0) {
          setFlights(data.flights);
          setActiveFlightIndex(0);
          lastStateChangeRef.current = Date.now();
        }
      } else {
        setFlights((currentFlights) => currentFlights);
      }
    } catch (e: any) {
      console.warn("Could not query live flight API:", e.message || String(e));
      setFlights((currentFlights) => currentFlights);
    } finally {
      setLoadingFlights(false);
    }
  }, [coords, urlOptions.mode]);

  const triggerGPSRequest = useCallback(() => {
    const setUrlCoords = () => {
      const params = new URLSearchParams(window.location.search);
      const lat = Number(params.get("lat"));
      const lon = Number(params.get("lon") || params.get("lng"));
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        setCoords({ latitude: lat, longitude: lon });
        return true;
      }
      return false;
    };

    const setIpCoords = async () => {
      try {
        const response = await fetch("https://ipapi.co/json/", { cache: "no-store" });
        const data = await response.json();
        const lat = Number(data.latitude);
        const lon = Number(data.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          setCoords({ latitude: lat, longitude: lon });
          return;
        }
      } catch (e: any) {
        console.warn("IP location fallback failed:", e.message || String(e));
      }
      setCoords(DEFAULT_COORDS);
    };

    try {
      if (typeof window === "undefined") return;
      if (setUrlCoords()) return;
      if (!navigator || !navigator.geolocation || !window.isSecureContext) {
        void setIpCoords();
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCoords({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude
          });
        },
        (err) => {
          console.warn("GPS unavailable, using approximate location:", err.message || String(err));
          void setIpCoords();
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
      );
    } catch (e: any) {
      console.warn("Geolocation request failed:", e.message || String(e));
      void setIpCoords();
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      triggerGPSRequest();
    }, 0);
    return () => clearTimeout(timer);
  }, [triggerGPSRequest]);

  // Refetch flight data periodically
  useEffect(() => {
    if (coords) {
      let active = true;
      const timer = setTimeout(() => {
        if (active) {
          fetchFlights();
        }
      }, 0);

      const interval = setInterval(() => {
        if (active) {
          fetchFlights();
        }
      }, 60000);

      return () => {
        active = false;
        clearTimeout(timer);
        clearInterval(interval);
      };
    }
  }, [coords, fetchFlights]);

  // Determine transition timing based on traffic density
  const currentIntervalMs = useMemo(() => {
    const count = flights.length;
    if (count <= 2) return 42000;
    if (count <= 5) return 34000;
    return 26000;
  }, [flights]);

  // Handle active flights rotation interval & progress indicator
  useEffect(() => {
    if (flights.length === 0) return;

    const timer = setInterval(() => {
      const now = Date.now();
      const lastChange = lastStateChangeRef.current || now;
      const elapsed = now - lastChange;
      const progress = Math.max(0, Math.min(100, 100 - (elapsed / currentIntervalMs) * 100));
      setScreenTimeRemaining(progress);

      if (elapsed >= currentIntervalMs) {
        setActiveFlightIndex((prev) => (prev + 1) % flights.length);
        lastStateChangeRef.current = now;
      }
    }, 100);

    return () => clearInterval(timer);
  }, [flights, currentIntervalMs]);

  // Render animation frames onto the canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let localFrameId: number;

    const render = () => {
      // Glimmering LED effect coefficients
      const scanLineOpacity = 0.4 + Math.sin(Date.now() / 800) * 0.12;

      // 1. Setup double buffer pixel array representing the LED display state
      const pixelGrid = Array.from({ length: ROWS }, () => Array(COLS).fill(0));

      const activeFlight = flights[activeFlightIndex];

      if (loadingFlights && flights.length === 0) {
        const sweep = Math.floor((Date.now() / 45) % COLS);
        for (let row = 0; row < ROWS; row += 2) {
          pixelGrid[row][sweep] = 2;
        }
        const dots = ".".repeat(Math.floor(Date.now() / 450) % 4);
        drawCenteredString(pixelGrid, "LOADING" + dots, COLS / 2, 27, 1, 2);
      } else if (flights.length === 0) {
        const dots = ".".repeat(Math.floor(Date.now() / 450) % 4);
        drawCenteredString(pixelGrid, "LOADING" + dots, COLS / 2, 27, 1, 2);
      } else if (activeFlight) {
        // --- 2. RENDER ACTIVE FLIGHT DETAILS ---
        const showImperial = Math.floor((Date.now() - lastStateChangeRef.current) / 9000) % 2 === 1;
        
        const logoMatrix = activeFlight.logoSvg ? logoMatrixCacheRef.current.get(activeFlight.logoSvg) : undefined;
        if (logoMatrix) {
          drawLogoMatrix(pixelGrid, logoMatrix);
        } else {
          drawFallbackLogo(pixelGrid, activeFlight.logoType);
        }

        // Row 1: Flight Number callsign (Scale 2, starts at y = 2)
        drawScrollString(pixelGrid, activeFlight.callsign, TEXT_X, 2, TEXT_WIDTH, 2, 2);
        
        // Row 2: Route when known, otherwise the most useful identity for this aircraft.
        const identityLine = activeFlight.route || (/^N[0-9]/.test(activeFlight.callsign) ? activeFlight.aircraft : activeFlight.airline);
        drawScrollString(pixelGrid, identityLine, TEXT_X, 18, TEXT_WIDTH, 1, 2);
        
        // Row 3: Real positional telemetry (Scale 1, starts at y = 26)
        const formattedDistance = showImperial
          ? toMiles(activeFlight.distanceKm).toFixed(1) + "MI"
          : activeFlight.distanceKm.toFixed(1) + "KM";
        const formattedPosition = "DST:" + formattedDistance + ",BRG:" + activeFlight.bearing + "DEG";
        drawScrollString(pixelGrid, formattedPosition, TEXT_X, 26, TEXT_WIDTH, 1, 2);

        // C) Draw Bottom Zone Layout (y: 36-63, height 28)
        // Bottom Row 1 alternates metric and imperial speed.
        const formattedSpeed = showImperial
          ? Math.round(toMph(activeFlight.speed)) + "MPH"
          : activeFlight.speed + "KPH";
        const formattedAltSpd = "ALT:" + (activeFlight.altitude / 1000).toFixed(1) + "KFT,SPD:" + formattedSpeed;
        drawScrollString(pixelGrid, formattedAltSpd, 3, 38, 122, 1, 2);

        // Bottom Row 2: Trk:[value]deg,Vr:[value]fpm (Row y = 48, scale 1)
        const vrSign = activeFlight.verticalRate >= 0 ? "+" : "";
        const formattedTrkVr = "TRK:" + activeFlight.track + "DEG,VR:" + vrSign + activeFlight.verticalRate + "FPM";
        drawScrollString(pixelGrid, formattedTrkVr, 3, 48, 122, 1, 1);

        // D) Render Bottom LED timing progress bar (Row 58)
        const progressCols = Math.round((screenTimeRemaining / 100) * COLS);
        for (let col = 0; col < COLS; col++) {
          pixelGrid[58][col] = col < progressCols ? 2 : 0;
        }
      }

      if (urlOptions.debug && apiMeta) {
        const debugLine =
          "SRC:" +
          apiMeta.source.replace(/_/g, "-").toUpperCase().slice(0, 12) +
          ",M:" +
          apiMeta.mode.toUpperCase().slice(0, 4) +
          ",F:" +
          flights.length +
          ",R:" +
          apiMeta.routeCount +
          ",C:" +
          apiMeta.commercialCount;
        clearGridRect(pixelGrid, 0, 56, COLS, 8);
        drawScrollString(pixelGrid, debugLine, 3, 56, 122, 1, 4, 300);
      }

      clearGridRect(pixelGrid, HELP_HITBOX.x - 1, HELP_HITBOX.y - 1, HELP_HITBOX.width + 2, HELP_HITBOX.height + 2);
      if (showHelp) {
        drawHelpOverlay(pixelGrid);
      }
      drawHelpIcon(pixelGrid, showHelp);

      // Handle the 150ms instant step-flicker transition on state updates
      const now = Date.now();
      const isFlickering = now - lastStateChangeRef.current < 150;
      if (isFlickering) {
        // Simulate physical gate switching noise by randomized signal dropping
        const noiseSeed = Math.sin(now) * 5000;
        const scanlineDropY = Math.floor(Math.abs(noiseSeed) % ROWS);
        for (let c = 0; c < COLS; c++) {
          if (scanlineDropY >= 0 && scanlineDropY < ROWS) {
            pixelGrid[scanlineDropY][c] = 0;
          }
          if (Math.abs(noiseSeed * (c + 1)) % 10 < 3) {
            const randomR = Math.floor(Math.abs(noiseSeed + c) % ROWS);
            pixelGrid[randomR][c] = 0;
          }
        }
      }

      // 3. PHYSICAL CANVAS RENDERING OF THE MATRIX PIXELS
      ctx.fillStyle = "#000000"; // True pitch black background
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const boardW = Math.min(canvas.width, canvas.height * 2);
      const boardH = boardW / 2;
      const boardX = (canvas.width - boardW) / 2;
      const boardY = (canvas.height - boardH) / 2;
      const cell = boardW / COLS;
      const radius = cell * 0.44;

      const drawUnlitLed = (px: number, py: number) => {
        ctx.beginPath();
        ctx.arc(px, py, radius * 0.75, 0, 2 * Math.PI);
        ctx.fillStyle = "#121212";
        ctx.fill();

        ctx.beginPath();
        ctx.arc(px, py, radius * 0.22, 0, 2 * Math.PI);
        ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
        ctx.fill();
      };

      const startCol = Math.floor(-boardX / cell) - 1;
      const endCol = Math.ceil((canvas.width - boardX) / cell) + 1;
      const startRow = Math.floor(-boardY / cell) - 1;
      const endRow = Math.ceil((canvas.height - boardY) / cell) + 1;

      for (let r = startRow; r <= endRow; r++) {
        for (let c = startCol; c <= endCol; c++) {
          drawUnlitLed(boardX + c * cell + cell / 2, boardY + r * cell + cell / 2);
        }
      }

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const v = pixelGrid[r][c];

          if (v > 0) {
            const px = boardX + c * cell + cell / 2;
            const py = boardY + r * cell + cell / 2;
            const ledColor = LED_COLORS[v] || LED_COLORS[2];
            
            // Replicate physical glow halo using canvas drop shadows
            ctx.shadowBlur = 6;
            ctx.shadowColor = ledColor.glow;
            
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, 2 * Math.PI);
            ctx.fillStyle = ledColor.fill;
            ctx.fill();
            
            // Reset shadows for high fidelity performance
            ctx.shadowBlur = 0;

            // Draw higher intensity hot white central core in lit pixels
            ctx.beginPath();
            ctx.arc(px, py, radius * 0.35, 0, 2 * Math.PI);
            ctx.fillStyle = ledColor.core;
            ctx.fill();
          }
        }
      }

      ctx.fillStyle = `rgba(0, 0, 0, ${0.1 * scanLineOpacity})`;
      for (let y = 0; y < canvas.height; y += 6) {
        ctx.fillRect(0, y, canvas.width, 1);
      }

      localFrameId = requestAnimationFrame(render);
    };

    localFrameId = requestAnimationFrame(render);

    return () => cancelAnimationFrame(localFrameId);
  }, [flights, activeFlightIndex, loadingFlights, screenTimeRemaining, showHelp, urlOptions.debug, apiMeta]);

  // Adjust canvas physical sizes dynamically
  useEffect(() => {
    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
      const targetW = Math.max(1, Math.floor(container.clientWidth * dpr));
      const targetH = Math.max(1, Math.floor(container.clientHeight * dpr));

      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    const timer = setTimeout(resizeCanvas, 200);

    return () => {
      window.removeEventListener("resize", resizeCanvas);
      clearTimeout(timer);
    };
  }, []);

  const getGridPoint = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const boardW = Math.min(rect.width, rect.height * 2);
    const boardH = boardW / 2;
    const boardX = (rect.width - boardW) / 2;
    const boardY = (rect.height - boardH) / 2;
    const localX = event.clientX - rect.left - boardX;
    const localY = event.clientY - rect.top - boardY;

    return {
      x: (localX / boardW) * COLS,
      y: (localY / boardH) * ROWS,
    };
  }, []);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const point = getGridPoint(event);
    setShowHelp(Boolean(point && isHelpGridPoint(point.x, point.y)));
  }, [getGridPoint]);

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const point = getGridPoint(event);
    if (point && isHelpGridPoint(point.x, point.y)) {
      if (event.pointerType === "touch") {
        setShowHelp((current) => !current);
      } else {
        setShowHelp(true);
      }
    } else if (event.pointerType === "touch") {
      setShowHelp(false);
    }
  }, [getGridPoint]);

  return (
    <main className="flighter-stage select-none bg-black touch-none">
      <div
        ref={containerRef}
        className="flighter-surface bg-black"
        onPointerMove={handlePointerMove}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setShowHelp(false);
        }}
        onPointerDown={handlePointerDown}
      >
        <canvas ref={canvasRef} className="block h-full w-full bg-black" />
      </div>
    </main>
  );
}
