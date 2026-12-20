// «external» Maps Gateway – implements IMapsGateway.
// No paid maps API is used during the course, so this gateway geocodes against
// a gazetteer of Texas cities (the region used in the Figma screens) and
// estimates road distance and travel time from coordinates plus a time-of-day
// traffic factor. Swapping in Google/Mapbox later only means writing another
// class with the same three methods (dependency inversion).

export const CITIES = {
  'Austin': [30.2672, -97.7431],
  'Round Rock': [30.5083, -97.6789],
  'Georgetown': [30.6333, -97.6770],
  'San Marcos': [29.8833, -97.9414],
  'Temple': [31.0982, -97.3428],
  'Killeen': [31.1171, -97.7278],
  'Waco': [31.5493, -97.1467],
  'Dallas': [32.7767, -96.7970],
  'Fort Worth': [32.7555, -97.3308],
  'Arlington': [32.7357, -97.1081],
  'Plano': [33.0198, -96.6989],
  'Houston': [29.7604, -95.3698],
  'San Antonio': [29.4241, -98.4936],
  'Bryan': [30.6744, -96.3700],
  'College Station': [30.6280, -96.3344],
  'Pflugerville': [30.4394, -97.6200],
  'Cedar Park': [30.5052, -97.8203],
  'Irving': [32.8140, -96.9489],
  'Garland': [32.9126, -96.6389],
  'Mesquite': [32.7668, -96.5992],
  'New Braunfels': [29.7030, -98.1245],
  'Seguin': [29.5688, -97.9647],
  'Boerne': [29.7947, -98.7320],
};

const ROAD_FACTOR = 1.3;   // straight line → road distance
const BASE_SPEED = 62;     // km/h average including urban segments

function levenshtein(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function hash(s) {
  let h = 2166136261;
  for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

export function haversineKm([lat1, lng1], [lat2, lng2]) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function trafficFactor(date = new Date()) {
  // Hour in Central Time (UTC-6) – peak hours are slower.
  const h = (date.getUTCHours() + 18) % 24;
  if ((h >= 7 && h < 9) || (h >= 16 && h < 19)) return 1.45;
  if (h >= 11 && h < 14) return 1.15;
  if (h >= 22 || h < 6) return 0.9;
  return 1.0;
}

export class MapsGateway {
  constructor() {
    this.available = true;          // toggled from Settings to demo the "gateway down" alternate flow
    this.cache = new Map();
  }

  /** Validate and geocode an address. Returns { valid, address, city, lat, lng, zone, suggestion } */
  geocode(address = '', city = '') {
    const street = String(address).trim();
    const cityName = Object.keys(CITIES).find((c) => c.toLowerCase() === String(city).trim().toLowerCase());
    const issues = [];
    if (!/^\d+\s+\S+/.test(street)) issues.push('Street address should start with a house number, e.g. "2200 Ross Ave"');
    if (!cityName) {
      const best = Object.keys(CITIES)
        .map((c) => [c, levenshtein(c, String(city).trim())])
        .sort((a, b) => a[1] - b[1])[0];
      return {
        valid: false,
        address: street,
        city,
        issues: [...issues, `"${city}" is not a city we deliver to`],
        suggestion: best && best[1] <= 4 ? { address: street, city: best[0] } : null,
        serviceCities: Object.keys(CITIES),
      };
    }
    if (issues.length) return { valid: false, address: street, city: cityName, issues, suggestion: null };
    const [clat, clng] = CITIES[cityName];
    const r1 = hash(street + cityName), r2 = hash(cityName + street);
    const lat = clat + (r1 - 0.5) * 0.09;
    const lng = clng + (r2 - 0.5) * 0.09;
    const zone = `${cityName.slice(0, 3).toUpperCase()}-${lat > clat ? 'N' : 'S'}${lng > clng ? 'E' : 'W'}`;
    return { valid: true, address: street, city: cityName, lat, lng, zone, issues: [] };
  }

  /** Text search for address suggestions. */
  suggest(text = '') {
    const t = text.toLowerCase();
    return Object.keys(CITIES).filter((c) => c.toLowerCase().includes(t)).slice(0, 5);
  }

  /** Travel-time matrix between points [[lat,lng],...]. Returns { km[][], minutes[][], live } */
  getTravelTimes(points, at = new Date()) {
    const live = this.available;
    const traffic = live ? trafficFactor(at) : 1.0; // cached distances ignore live traffic
    const n = points.length;
    const km = Array.from({ length: n }, () => Array(n).fill(0));
    const minutes = Array.from({ length: n }, () => Array(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = haversineKm(points[i], points[j]) * ROAD_FACTOR;
        km[i][j] = d;
        minutes[i][j] = (d / BASE_SPEED) * 60 * traffic;
      }
    return { km, minutes, live, traffic };
  }
}

export const mapsGateway = new MapsGateway();
