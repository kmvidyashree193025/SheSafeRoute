/**
 * map.js
 * Manages real interactive Leaflet.js + OpenStreetMap rendering, user GPS
 * current-location marker + accuracy radius, color-coded safety markers,
 * Nominatim forward/reverse geocoding, real OSRM street routing, and the
 * transparent safety scoring engine.
 */

import { CATEGORY_META } from './firebase.js';

let mainMap = null;
let previewMap = null;
let markerLayerGroup = null;
let userLocationLayerGroup = null;
let previewUserLayerGroup = null;
let routeLayerGroup = null;
let previewRouteLayerGroup = null;
let endpointLayerGroup = null;

let fastestPolyline = null;
let safestPolyline = null;

const markerById = new Map();
let activeFilter = 'all';
let pickMode = null; // null | 'report' | 'start' | 'end'
let onPickCallback = null;
let onQuickActionCallback = null;
let onMapErrorCallback = null;
let latestUserPosition = null; // { lat, lng, accuracy }
let tileErrorNotified = false;
let resizeObserver = null;

// Neutral initial overview before GPS or location search resolves
const INITIAL_WORLD_VIEW = [20, 0];
const INITIAL_WORLD_ZOOM = 2;
const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/**
 * Initializes the main interactive Leaflet map and hero preview map.
 */
export function initMaps({ onMapPick, onPopupQuickAction, onMapError }) {
  onPickCallback = onMapPick;
  onPopupQuickAction = onPopupQuickAction;
  onQuickActionCallback = onPopupQuickAction;
  onMapErrorCallback = onMapError;

  if (typeof window.L === 'undefined') {
    onMapErrorCallback?.('Map library (Leaflet) failed to load. Please check your internet connection and reload.');
    return false;
  }

  const mainContainer = document.getElementById('map');
  if (!mainContainer) {
    onMapErrorCallback?.('Map container element could not be found.');
    return false;
  }

  try {
    mainMap = L.map(mainContainer, {
      center: INITIAL_WORLD_VIEW,
      zoom: INITIAL_WORLD_ZOOM,
      worldCopyJump: true,
      scrollWheelZoom: true,
      zoomControl: true
    });

    const mainTiles = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    });

    mainTiles.on('tileerror', () => {
      if (!tileErrorNotified) {
        tileErrorNotified = true;
        onMapErrorCallback?.('OpenStreetMap tiles had trouble loading. Check your network connection or try zooming/panning again.');
      }
    });

    mainTiles.addTo(mainMap);

    routeLayerGroup = L.layerGroup().addTo(mainMap);
    markerLayerGroup = L.layerGroup().addTo(mainMap);
    endpointLayerGroup = L.layerGroup().addTo(mainMap);
    userLocationLayerGroup = L.layerGroup().addTo(mainMap);

    // Hero live OpenStreetMap preview
    const previewContainer = document.getElementById('hero-preview-map');
    if (previewContainer) {
      previewMap = L.map(previewContainer, {
        center: INITIAL_WORLD_VIEW,
        zoom: INITIAL_WORLD_ZOOM,
        worldCopyJump: true,
        zoomControl: true,
        attributionControl: false
      });

      L.tileLayer(OSM_TILE_URL, {
        maxZoom: 19
      }).addTo(previewMap);

      previewRouteLayerGroup = L.layerGroup().addTo(previewMap);
      previewUserLayerGroup = L.layerGroup().addTo(previewMap);
    }

    // Handle clicks on the main map for picking coordinates or quick actions
    mainMap.on('click', (event) => {
      const { lat, lng } = event.latlng;
      if (pickMode && onPickCallback) {
        const currentMode = pickMode;
        setMapPickMode(null);
        onPickCallback(currentMode, lat, lng);
        return;
      }

      const popupEl = document.createElement('div');
      popupEl.className = 'popup-card';
      popupEl.innerHTML = `
        <span class="badge badge-pink">Map Location Selected</span>
        <h4>${lat.toFixed(5)}, ${lng.toFixed(5)}</h4>
        <p>Use this geographical location to log a safety report or plan a route.</p>
        <div style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
          <button type="button" class="btn btn-sm btn-primary" data-action="report">Report Safety Info Here</button>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="start">Set Start</button>
            <button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="end">Set End</button>
          </div>
        </div>
      `;

      popupEl.querySelectorAll('button[data-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          mainMap.closePopup();
          if (onQuickActionCallback) {
            onQuickActionCallback(btn.dataset.action, lat, lng);
          }
        });
      });

      L.popup().setLatLng([lat, lng]).setContent(popupEl).openOn(mainMap);
    });

    // Observe container resize so tiles never clip on mobile orientation change or layout shift
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        refreshMapLayout();
      });
      resizeObserver.observe(mainContainer);
      if (previewContainer) resizeObserver.observe(previewContainer);
    }

    // Ensure initial sizing after fonts/CSS settle
    setTimeout(() => refreshMapLayout(), 200);
    return true;
  } catch (err) {
    console.error('Failed to initialize Leaflet map:', err);
    onMapErrorCallback?.('Unable to initialize the interactive map. Please refresh the page.');
    return false;
  }
}

/**
 * Sets or clears map pick mode ('report' | 'start' | 'end' | null).
 */
export function setMapPickMode(mode) {
  pickMode = mode;
  const mapEl = document.getElementById('map');
  if (mapEl) {
    mapEl.style.cursor = mode ? 'crosshair' : '';
  }
}

export function getMapPickMode() {
  return pickMode;
}

export function getLatestUserPosition() {
  return latestUserPosition;
}

/**
 * Renders or updates the user's real GPS current-location marker and accuracy
 * circle on both the main map and the hero preview map.
 */
export function setUserLocationMarker(lat, lng, accuracy = 50, { panMap = true, onUseAsStart = null } = {}) {
  latestUserPosition = { lat, lng, accuracy };
  if (!mainMap || !userLocationLayerGroup) return;

  userLocationLayerGroup.clearLayers();

  const gpsIcon = L.divIcon({
    className: 'custom-pin-wrapper',
    html: '<div class="user-location-pin" title="Your Current Location"><span></span></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });

  const safeAccuracy = Number.isFinite(accuracy) && accuracy > 0 ? Math.min(accuracy, 2000) : 50;
  L.circle([lat, lng], {
    radius: safeAccuracy,
    color: '#6d28d9',
    weight: 1.5,
    fillColor: '#a855f7',
    fillOpacity: 0.14
  }).addTo(userLocationLayerGroup);

  const popupEl = document.createElement('div');
  popupEl.className = 'popup-card';
  popupEl.innerHTML = `
    <span class="badge badge-pink">Current GPS Location</span>
    <h4>You Are Here</h4>
    <p>Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}<br>Accuracy: &plusmn;${Math.round(safeAccuracy)} m</p>
    <button type="button" class="btn btn-sm btn-primary full-width" data-use-gps-start="true">Use as Starting Location</button>
  `;
  popupEl.querySelector('[data-use-gps-start]')?.addEventListener('click', () => {
    mainMap.closePopup();
    onUseAsStart?.(lat, lng);
  });

  L.marker([lat, lng], { icon: gpsIcon, zIndexOffset: 900 })
    .bindPopup(popupEl)
    .addTo(userLocationLayerGroup);

  if (previewMap && previewUserLayerGroup) {
    previewUserLayerGroup.clearLayers();
    L.circle([lat, lng], {
      radius: safeAccuracy,
      color: '#6d28d9',
      weight: 1,
      fillColor: '#a855f7',
      fillOpacity: 0.15
    }).addTo(previewUserLayerGroup);
    L.marker([lat, lng], { icon: gpsIcon, zIndexOffset: 900 }).addTo(previewUserLayerGroup);
  }

  if (panMap) {
    mainMap.setView([lat, lng], 15, { animate: true });
    if (previewMap) {
      previewMap.setView([lat, lng], 14, { animate: true });
    }
  }
}

/**
 * Builds a color-coded Leaflet DivIcon for a safety report.
 */
function createSafetyMarkerIcon(category) {
  const meta = CATEGORY_META[category] || CATEGORY_META['Poor Street Lighting'];
  const pinClass = `pin-${meta.markerColor}`;
  return L.divIcon({
    className: 'custom-pin-wrapper',
    html: `<div class="safety-pin ${pinClass}" title="${category}"><span>${meta.shortCode}</span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -26]
  });
}

function createEndpointIcon(label, type) {
  return L.divIcon({
    className: 'custom-pin-wrapper',
    html: `<div class="endpoint-pin endpoint-${type}">${label}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });
}

/**
 * Escapes HTML to safely render user-provided strings inside Leaflet popups.
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = String(text || '');
  return div.innerHTML;
}

/**
 * Renders safety markers onto the map respecting the active category filter.
 */
export function renderSafetyMarkers(reports, filter = activeFilter) {
  activeFilter = filter;
  if (!markerLayerGroup) return;

  markerLayerGroup.clearLayers();
  markerById.clear();

  reports.forEach((report) => {
    const meta = CATEGORY_META[report.category];
    if (!meta) return;

    if (filter !== 'all' && meta.group !== filter) {
      return;
    }

    const badgeClass =
      meta.markerColor === 'red'
        ? 'badge-red'
        : meta.markerColor === 'yellow'
        ? 'badge-yellow'
        : 'badge-green';

    const verificationBadge = report.isVerified
      ? '<span class="badge badge-green">Reviewed Report</span>'
      : '<span class="badge badge-neutral">Unverified Community Report</span>';

    const formattedDate = report.createdAt
      ? new Date(report.createdAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        })
      : 'Recent';

    const popupHtml = `
      <div class="popup-card">
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <span class="badge ${badgeClass}">${escapeHtml(report.category)}</span>
          ${verificationBadge}
        </div>
        <h4>${escapeHtml(report.locationName)}</h4>
        <p>${escapeHtml(report.description)}</p>
        <span class="popup-meta">
          Area: <strong>${escapeHtml(report.areaName)}</strong> &bull; Logged: ${escapeHtml(formattedDate)}
        </span>
      </div>
    `;

    const marker = L.marker([report.lat, report.lng], {
      icon: createSafetyMarkerIcon(report.category)
    }).bindPopup(popupHtml);

    marker.addTo(markerLayerGroup);
    markerById.set(report.id, marker);
  });
}

/**
 * Pans to a specific safety report marker and opens its popup.
 */
export function focusReportMarker(reportId) {
  const marker = markerById.get(reportId);
  if (!marker || !mainMap) return;
  mainMap.setView(marker.getLatLng(), 16, { animate: true });
  marker.openPopup();
}

/* ==========================================================================
   Geocoding, Reverse Geocoding & Distance Math
   ========================================================================== */

/**
 * Calculates great-circle distance in meters between two [lat, lng] points.
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointToSegmentMeters(pLat, pLng, aLat, aLng, bLat, bLng) {
  const cosLat = Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  const px = pLng * cosLat;
  const py = pLat;
  const ax = aLng * cosLat;
  const ay = aLat;
  const bx = bLng * cosLat;
  const by = bLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const projLng = (ax + t * dx) / cosLat;
  const projLat = ay + t * dy;
  return haversineMeters(pLat, pLng, projLat, projLng);
}

function minDistanceToRouteMeters(report, coords) {
  if (!coords || coords.length === 0) return Infinity;
  if (coords.length === 1) {
    return haversineMeters(report.lat, report.lng, coords[0][0], coords[0][1]);
  }
  let minDist = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = pointToSegmentMeters(
      report.lat,
      report.lng,
      coords[i][0],
      coords[i][1],
      coords[i + 1][0],
      coords[i + 1][1]
    );
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function polylineDistanceMeters(coords) {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += haversineMeters(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
  }
  return total;
}

/**
 * Resolves a real address, street, landmark, or coordinate pair using
 * OpenStreetMap Nominatim (prioritizing locations near the user's map view).
 */
export async function geocodeLocation(queryText) {
  const trimmed = String(queryText || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a location name or pick one on the map.');
  }

  // Handle "My Current Location"
  if (trimmed.toLowerCase() === 'my current location') {
    if (!latestUserPosition) {
      throw new Error('Current GPS location is not available yet. Click the GPS button or pick a start location on the map.');
    }
    return {
      name: 'My Current Location',
      displayName: `Current GPS (${latestUserPosition.lat.toFixed(4)}, ${latestUserPosition.lng.toFixed(4)})`,
      lat: latestUserPosition.lat,
      lng: latestUserPosition.lng
    };
  }

  // Handle explicit "lat, lng" coordinate input
  const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return {
        name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        displayName: `Coordinates (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        lat,
        lng
      };
    }
  }

  // Bias search toward current GPS position or active map viewbox if zoomed in
  let biasParams = '';
  const anchor = latestUserPosition || (mainMap && mainMap.getZoom() >= 9 ? mainMap.getCenter() : null);
  if (anchor) {
    const delta = 0.25;
    const left = (anchor.lng - delta).toFixed(4);
    const right = (anchor.lng + delta).toFixed(4);
    const top = (anchor.lat + delta).toFixed(4);
    const bottom = (anchor.lat - delta).toFixed(4);
    biasParams = `&viewbox=${left},${top},${right},${bottom}&bounded=0`;
  }

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(trimmed)}${biasParams}`;
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`Location lookup service returned HTTP ${response.status}. Try again or click the map pin icon.`);
  }

  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error(`Could not find "${trimmed}". Try adding a city/area name or click the map pin icon to select it directly.`);
  }

  const hit = results[0];
  return {
    name: trimmed,
    displayName: hit.display_name.split(',').slice(0, 3).join(', '),
    lat: Number(hit.lat),
    lng: Number(hit.lon)
  };
}

/**
 * Best-effort reverse geocoding for GPS coordinates or map-picked locations.
 */
export async function reverseGeocode(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=16`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data.address || {};
    const label = [addr.road || addr.neighbourhood || addr.suburb, addr.city || addr.town || addr.village]
      .filter(Boolean)
      .join(', ');
    return {
      shortName: label || (data.display_name ? data.display_name.split(',').slice(0, 2).join(', ') : null),
      areaName: addr.suburb || addr.neighbourhood || addr.city_district || addr.town || addr.city || ''
    };
  } catch {
    return null;
  }
}

/* ==========================================================================
   Safety Scoring Engine
   ========================================================================== */

/**
 * Evaluates a route polyline against all known community safety reports.
 * Returns a deterministic, transparent score out of 100 plus an itemized breakdown.
 */
export function scoreRouteAgainstReports(coords, reports, timeContext = 'night') {
  const PROXIMITY_THRESHOLD_M = 210;
  let score = 70;
  let riskCount = 0;
  let cautionCount = 0;
  let safeCount = 0;
  const breakdown = [];
  const nearbyReports = [];

  reports.forEach((report) => {
    const meta = CATEGORY_META[report.category];
    if (!meta) return;

    const dist = minDistanceToRouteMeters(report, coords);
    if (dist > PROXIMITY_THRESHOLD_M) return;

    const proximityFactor = 1 - (dist / PROXIMITY_THRESHOLD_M) * 0.45;
    const verificationFactor = report.isVerified ? 1.0 : 0.75;
    const rawWeight = timeContext === 'night' ? meta.nightWeight : meta.weight;
    const delta = Math.round(rawWeight * proximityFactor * verificationFactor);

    score += delta;
    nearbyReports.push({ report, dist: Math.round(dist), delta });

    if (meta.group === 'risk') riskCount += 1;
    else if (meta.group === 'caution') cautionCount += 1;
    else safeCount += 1;

    const sign = delta >= 0 ? `+${delta}` : `${delta}`;
    const tag = report.isVerified ? '' : ' [Unverified]';
    breakdown.push(
      `${sign} pts: ${report.category} at ${report.locationName}${tag} (${Math.round(dist)}m away)`
    );
  });

  const finalScore = Math.max(12, Math.min(98, score));

  if (breakdown.length === 0) {
    breakdown.push('No community safety reports logged within 210m of this corridor yet (baseline score 70/100).');
  } else {
    breakdown.unshift(`Base corridor score: 70/100 (${timeContext === 'night' ? 'Night lighting priority active' : 'Daytime weighting'}).`);
  }

  return {
    score: finalScore,
    riskCount,
    cautionCount,
    safeCount,
    nearbyReports,
    breakdown
  };
}

/* ==========================================================================
   Real Street Routing & Comparison (Fastest vs Safest)
   ========================================================================== */

/**
 * Queries free OSRM public routing server for real street paths.
 */
async function fetchOsrmRoutes(waypoints, profile = 'foot') {
  const coordStr = waypoints.map((pt) => `${pt.lng},${pt.lat}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/${profile}/${coordStr}?alternatives=3&overview=full&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OSRM error ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
    throw new Error('No street route found between those points');
  }
  return data.routes.map((r) => ({
    coords: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    distanceM: r.distance,
    durationSec: profile === 'foot' ? r.duration : r.distance / 1.32 // normalize walking ETA if driving profile fallback used
  }));
}

function computeSafeDetourWaypoint(start, end, reports, timeContext) {
  const midLat = (start.lat + end.lat) / 2;
  const midLng = (start.lng + end.lng) / 2;
  const dLat = end.lat - start.lat;
  const dLng = end.lng - start.lng;
  const len = Math.hypot(dLat, dLng) || 0.005;

  const offsetScale = Math.min(0.012, Math.max(0.0025, len * 0.25));
  const candA = { lat: midLat - (dLng / len) * offsetScale, lng: midLng + (dLat / len) * offsetScale };
  const candB = { lat: midLat + (dLng / len) * offsetScale, lng: midLng - (dLat / len) * offsetScale };

  const scoreA = scoreRouteAgainstReports([[start.lat, start.lng], [candA.lat, candA.lng], [end.lat, end.lng]], reports, timeContext).score;
  const scoreB = scoreRouteAgainstReports([[start.lat, start.lng], [candB.lat, candB.lng], [end.lat, end.lng]], reports, timeContext).score;
  return scoreA >= scoreB ? candA : candB;
}

/**
 * Computes Fastest Route (Red) and Safest Suggested Route (Green) between
 * real geographical start and end points, scores them using community reports,
 * and draws both on the map.
 */
export async function computeAndRenderRoutes({ start, end, reports, timeContext = 'night' }) {
  let candidateRoutes = [];
  let usedFallback = false;

  try {
    let osrmDirect = [];
    try {
      osrmDirect = await fetchOsrmRoutes([start, end], 'foot');
    } catch {
      osrmDirect = await fetchOsrmRoutes([start, end], 'driving');
    }

    candidateRoutes.push(
      ...osrmDirect.map((r, idx) => ({
        name: idx === 0 ? 'Shortest Street Route' : `Alternative Street Route ${idx + 1}`,
        ...r
      }))
    );

    if (candidateRoutes.length < 2) {
      const detourPt = computeSafeDetourWaypoint(start, end, reports, timeContext);
      try {
        const detourRoutes = await fetchOsrmRoutes([start, detourPt, end], 'foot');
        if (detourRoutes[0]) {
          candidateRoutes.push({
            name: 'Alternative Corridor Route',
            ...detourRoutes[0]
          });
        }
      } catch {
        // Ignore optional detour failure when primary OSRM route succeeded
      }
    }
  } catch (err) {
    console.warn('OSRM street routing unavailable, using direct coordinate fallback:', err);
    usedFallback = true;
    const detourPt = computeSafeDetourWaypoint(start, end, reports, timeContext);
    const directCoords = [[start.lat, start.lng], [end.lat, end.lng]];
    const detourCoords = [[start.lat, start.lng], [detourPt.lat, detourPt.lng], [end.lat, end.lng]];
    const d1 = polylineDistanceMeters(directCoords);
    const d2 = polylineDistanceMeters(detourCoords);

    candidateRoutes = [
      { name: 'Direct Path (Routing Fallback)', coords: directCoords, distanceM: d1, durationSec: d1 / 1.32 },
      { name: 'Alternative Path (Routing Fallback)', coords: detourCoords, distanceM: d2, durationSec: d2 / 1.32 }
    ];
  }

  const scoredRoutes = candidateRoutes.map((route) => {
    const analysis = scoreRouteAgainstReports(route.coords, reports, timeContext);
    return {
      ...route,
      distanceKm: (route.distanceM / 1000).toFixed(2),
      durationMin: Math.max(1, Math.round(route.durationSec / 60)),
      ...analysis
    };
  });

  const fastest = [...scoredRoutes].sort((a, b) => a.durationSec - b.durationSec)[0];
  const safest = [...scoredRoutes].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.safeCount - a.safeCount;
  })[0];

  drawRoutesOnMaps(start, end, fastest, safest);

  return { fastest, safest, allCandidates: scoredRoutes, usedFallback };
}

/**
 * Draws the Fastest (Red) and Safest (Green) polylines and endpoint markers.
 */
function drawRoutesOnMaps(start, end, fastest, safest) {
  if (!mainMap || !routeLayerGroup || !endpointLayerGroup) return;

  routeLayerGroup.clearLayers();
  endpointLayerGroup.clearLayers();

  fastestPolyline = L.polyline(fastest.coords, {
    color: '#ef4444',
    weight: 6,
    opacity: 0.85,
    dashArray: '10, 7'
  })
    .bindPopup(`<strong>Fastest Route (Red)</strong><br>${fastest.distanceKm} km &bull; ${fastest.durationMin} min &bull; Safety: ${fastest.score}/100`)
    .addTo(routeLayerGroup);

  safestPolyline = L.polyline(safest.coords, {
    color: '#10b981',
    weight: 7,
    opacity: 0.92
  })
    .bindPopup(`<strong>Safest Suggested Route (Green)</strong><br>${safest.distanceKm} km &bull; ${safest.durationMin} min &bull; Safety: ${safest.score}/100`)
    .addTo(routeLayerGroup);

  L.marker([start.lat, start.lng], { icon: createEndpointIcon('A', 'start') })
    .bindPopup(`<strong>Start:</strong> ${escapeHtml(start.displayName || start.name)}`)
    .addTo(endpointLayerGroup);

  L.marker([end.lat, end.lng], { icon: createEndpointIcon('B', 'end') })
    .bindPopup(`<strong>Destination:</strong> ${escapeHtml(end.displayName || end.name)}`)
    .addTo(endpointLayerGroup);

  const bounds = L.latLngBounds([...fastest.coords, ...safest.coords]);
  mainMap.fitBounds(bounds, { padding: [45, 45] });

  if (previewMap && previewRouteLayerGroup) {
    previewRouteLayerGroup.clearLayers();
    L.polyline(fastest.coords, { color: '#ef4444', weight: 5, opacity: 0.85, dashArray: '8, 6' }).addTo(previewRouteLayerGroup);
    L.polyline(safest.coords, { color: '#10b981', weight: 6, opacity: 0.95 }).addTo(previewRouteLayerGroup);
    L.marker([start.lat, start.lng], { icon: createEndpointIcon('A', 'start') }).addTo(previewRouteLayerGroup);
    L.marker([end.lat, end.lng], { icon: createEndpointIcon('B', 'end') }).addTo(previewRouteLayerGroup);
    previewMap.fitBounds(bounds, { padding: [26, 26] });
  }
}

/**
 * Visually emphasizes either the Fastest or Safest route on the map.
 */
export function highlightRoute(type) {
  if (!fastestPolyline || !safestPolyline || !mainMap) return;

  if (type === 'fastest') {
    fastestPolyline.setStyle({ weight: 9, opacity: 1 }).bringToFront().openPopup();
    safestPolyline.setStyle({ weight: 4, opacity: 0.45 });
    mainMap.fitBounds(fastestPolyline.getBounds(), { padding: [45, 45] });
  } else {
    safestPolyline.setStyle({ weight: 9, opacity: 1 }).bringToFront().openPopup();
    fastestPolyline.setStyle({ weight: 4, opacity: 0.45 });
    mainMap.fitBounds(safestPolyline.getBounds(), { padding: [45, 45] });
  }
}

/**
 * Invalidates Leaflet map sizes (important for mobile viewports and dynamic containers).
 */
export function refreshMapLayout() {
  if (mainMap) mainMap.invalidateSize();
  if (previewMap) previewMap.invalidateSize();
}
