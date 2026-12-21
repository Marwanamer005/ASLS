// Leaflet map with OpenStreetMap tiles. Draws warehouses, numbered
// stops, routes (polylines) and a live vehicle marker.
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect } from 'react';

const pinIcon = (text, color = '#0f2e33', size = 26) => L.divIcon({
  className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2],
  html: `<div class="pin" style="background:${color};width:${size}px;height:${size}px">${text ?? ''}</div>`,
});
const depotIcon = L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15],
  html: '<div class="pin" style="background:#14a38b;width:30px;height:30px;border-radius:8px">DC</div>' });
const truckIcon = L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17],
  html: '<div class="pin" style="background:#2b6cb0;width:34px;height:34px;font-size:15px">🚚</div>' });

function Fit({ points }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    const valid = points.filter((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (valid.length === 1) map.setView(valid[0], 12);
    else if (valid.length > 1) map.fitBounds(valid, { padding: [30, 30], maxZoom: 13 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

/**
 * props:
 *  depots: [{lat,lng,name}]  stops: [{lat,lng,label,color,title}]
 *  routes: [{points:[[lat,lng]], color, dashed}]  vehicle: {lat,lng,title}
 */
export default function MapView({ depots = [], stops = [], routes = [], vehicle, className = '' }) {
  const pts = [...depots.map((d) => [d.lat, d.lng]), ...stops.map((s) => [s.lat, s.lng]), ...(vehicle ? [[vehicle.lat, vehicle.lng]] : [])];
  return (
    <div className={`map ${className}`}>
      <MapContainer center={[30.6, -97.5]} zoom={7} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
        <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19}
          referrerPolicy="strict-origin-when-cross-origin" /* OSM blocks tiles without a Referer; helmet's page default is no-referrer */ />
        {routes.map((r, i) => (
          <Polyline key={i} positions={r.points} pathOptions={{ color: r.color || '#14a38b', weight: r.weight || 4, opacity: r.opacity ?? 0.85, dashArray: r.dashed ? '6 8' : undefined }} />
        ))}
        {depots.map((d, i) => <Marker key={`d${i}`} position={[d.lat, d.lng]} icon={depotIcon}><Tooltip>{d.name}</Tooltip></Marker>)}
        {stops.map((s, i) => (
          <Marker key={`s${i}`} position={[s.lat, s.lng]} icon={pinIcon(s.label, s.color, s.size)}>{s.title && <Tooltip>{s.title}</Tooltip>}</Marker>
        ))}
        {vehicle && <Marker position={[vehicle.lat, vehicle.lng]} icon={truckIcon}><Tooltip>{vehicle.title || 'Vehicle'}</Tooltip></Marker>}
        <Fit points={pts} />
      </MapContainer>
    </div>
  );
}
