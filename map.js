/**
 * SheSafe Route – Interactive Leaflet Map, Routing & Safety Scoring Engine
 * -------------------------------------------------------------------------
 * Uses Leaflet.js + OpenStreetMap free tiles (zero paid APIs, zero AI required).
 * Implements:
 *   1. Color-coded safety markers (Red: risk, Yellow: caution, Green: safe)
 *   2. Click-on-map coordinate picker for reporting new areas
 *   3. Real graph-based Dijkstra Fastest Route vs. Safety-Weighted Route
 *   4. Transparent 0–98 safety scoring based on proximity to community reports
 *      (never 100/100 because no route is ever guaranteed safe)
 */

(function () {
  "use strict";

  const CATEGORY_META = {
    "Safe Shop": { severity: "safe", color: "green", icon: "✚", verifiedDelta: 9, pendingDelta: 3 },
    "Working Streetlight": { severity: "safe", color: "green", icon: "☀", verifiedDelta: 8, pendingDelta: 3 },
    "Crowded Public Area": { severity: "safe", color: "green", icon: "★", verifiedDelta: 10, pendingDelta: 4 },
    "Poor Street Lighting": { severity: "caution", color: "yellow", icon: "!", verifiedDelta: -14, pendingDelta: -5 },
    "Broken Footpath": { severity: "caution", color: "yellow", icon: "⚠", verifiedDelta: -9, pendingDelta: -3 },
    "Isolated Area": { severity: "risk", color: "red", icon: "×", verifiedDelta: -18, pendingDelta: -6 },
    "Harassment Report": { severity: "risk", color: "red", icon: "!", verifiedDelta: -24, pendingDelta: -8 }
  };

  /**
   * Fictional campus-neighborhood street graph for route comparison demo.
   * Coordinates overlay real OpenStreetMap background tiles for smooth zooming.
   */
  const NODES = {
    "College": { coords: [12.9729, 77.6012], isLandmark: true },
    "Library Gate": { coords: [12.9746, 77.6019], isLandmark: true },
    "Back Lane West": { coords: [12.9747, 77.6038], isLandmark: false },
    "Back Lane East": { coords: [12.9756, 77.6064], isLandmark: false },
    "Market Square": { coords: [12.9708, 77.6054], isLandmark: true },
    "Bus Stand": { coords: [12.9711, 77.6073], isLandmark: true },
    "Main Avenue": { coords: [12.9722, 77.6085], isLandmark: false },
    "PG / Hostel": { coords: [12.9745, 77.6098], isLandmark: true },
    "Metro Station": { coords: [12.9739, 77.6114], isLandmark: true },
    "Tech Park": { coords: [12.9776, 77.6088], isLandmark: true }
  };

  /** Road edges connecting landmarks with realistic street names. */
  const EDGES = [
    // Shorter northern back-lane route (passes sample risk & poor-light markers)
    { from: "College", to: "Library Gate", name: "Library Gate Road" },
    { from: "Library Gate", to: "Back Lane West", name: "Back Lane Shortcut" },
    { from: "Back Lane West", to: "Back Lane East", name: "Old Wall Shortcut" },
    { from: "Back Lane East", to: "PG / Hostel", name: "Warehouse Link Lane" },
    { from: "Back Lane East", to: "Tech Park", name: "Park Rear Walkway" },
    { from: "Library Gate", to: "Tech Park", name: "North Boundary Path" },

    // Slightly longer well-lit main road route (passes safe shop, lights & crowd)
    { from: "College", to: "Market Square", name: "College Main Road" },
    { from: "Market Square", to: "Bus Stand", name: "Market Square Promenade" },
    { from: "Bus Stand", to: "Main Avenue", name: "Main Avenue" },
    { from: "Main Avenue", to: "PG / Hostel", name: "Hostel Avenue (LED Lit)" },
    { from: "Main Avenue", to: "Metro Station", name: "Metro Plaza Road" },
    { from: "PG / Hostel", to: "Metro Station", name: "Plaza Connector" },
    { from: "PG / Hostel", to: "Tech Park", name: "Tech Park Boulevard" },
    { from: "Bus Stand", to: "Library Gate", name: "Cross Connector" }
  ];

  // Runtime Leaflet references
  let map = null;
  let reportLayer = null;
  let routeLayer = null;
  let landmarkLayer = null;
  let pickedPin = null;
  let activeFilter = "all";
  let pickMode = false;
  let allReports = [];
  let onMapPickCallback = null;
  let tileErrorCount = 0;

  /** Great-circle Haversine distance in kilometers between two [lat, lng] points. */
  function haversineKm(a, b) {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(b[0] - a[0]);
    const dLng = toRad(b[1] - a[1]);
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h =
      sinLat * sinLat +
      Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * sinLng * sinLng;
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  /** Minimum approximate distance in meters from point P to segment AB. */
  function pointToSegmentMeters(p, a, b) {
    const cosLat = Math.cos((p[0] * Math.PI) / 180);
    const toXY = (pt) => [pt[1] * 111320 * cosLat, pt[0] * 110540];
    const [px, py] = toXY(p);
    const [ax, ay] = toXY(a);
    const [bx, by] = toXY(b);
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  /** Minimum distance in meters from a report point to any segment of a polyline. */
  function distanceToPolylineMeters(point, coords) {
    let min = Infinity;
    for (let i = 0; i < coords.length - 1; i++) {
      const d = pointToSegmentMeters(point, coords[i], coords[i + 1]);
      if (d < min) min = d;
    }
    return min;
  }

  /** Resolve flexible user text to one of our known landmark names. */
  function resolveLandmark(input) {
    if (!input) return null;
    const clean = input.trim().toLowerCase();
    const keys = Object.keys(NODES).filter((k) => NODES[k].isLandmark);
    const exact = keys.find((k) => k.toLowerCase() === clean);
    if (exact) return exact;
    const partial = keys.find((k) => k.toLowerCase().includes(clean) || clean.includes(k.toLowerCase().split(" ")[0]));
    return partial || null;
  }

  /** Build undirected adjacency list with precomputed edge lengths. */
  function buildAdjacency(reports) {
    const adj = {};
    Object.keys(NODES).forEach((name) => {
      adj[name] = [];
    });

    for (const edge of EDGES) {
      const a = NODES[edge.from].coords;
      const b = NODES[edge.to].coords;
      const distKm = haversineKm(a, b);

      // Compute edge safety cost adjustment from nearby reports
      let safetyPenalty = 0;
      for (const r of reports) {
        const meta = CATEGORY_META[r.category];
        if (!meta) continue;
        const dMeters = pointToSegmentMeters([r.lat, r.lng], a, b);
        if (dMeters <= 175) {
          const delta = r.status === "verified" ? meta.verifiedDelta : meta.pendingDelta;
          // Negative delta raises routing cost strongly; positive delta slightly lowers it
          safetyPenalty += delta < 0 ? Math.abs(delta) * 0.045 : -delta * 0.015;
        }
      }

      const safeWeight = Math.max(0.05, distKm + safetyPenalty);
      adj[edge.from].push({ to: edge.to, distKm, safeWeight, street: edge.name });
      adj[edge.to].push({ to: edge.from, distKm, safeWeight, street: edge.name });
    }
    return adj;
  }

  /** Run Dijkstra shortest-path algorithm with a chosen weight key. */
  function runDijkstra(adj, start, end, weightKey) {
    const dist = {};
    const prev = {};
    const prevStreet = {};
    const unvisited = new Set(Object.keys(adj));

    unvisited.forEach((n) => {
      dist[n] = Infinity;
    });
    dist[start] = 0;

    while (unvisited.size) {
      let current = null;
      let best = Infinity;
      for (const n of unvisited) {
        if (dist[n] < best) {
          best = dist[n];
          current = n;
        }
      }
      if (current === null || current === end) break;
      unvisited.delete(current);

      for (const edge of adj[current]) {
        if (!unvisited.has(edge.to)) continue;
        const alt = dist[current] + edge[weightKey];
        if (alt < dist[edge.to]) {
          dist[edge.to] = alt;
          prev[edge.to] = current;
          prevStreet[edge.to] = edge.street;
        }
      }
    }

    const pathNodes = [];
    const streets = [];
    let cur = end;
    while (cur) {
      pathNodes.unshift(cur);
      if (prevStreet[cur]) streets.unshift(prevStreet[cur]);
      cur = prev[cur];
    }
    if (pathNodes[0] !== start) return null;
    return { pathNodes, streets };
  }

  /** Calculate total route distance, walking duration, and transparent safety score. */
  function scoreRoute(pathResult, reports) {
    const coords = pathResult.pathNodes.map((n) => NODES[n].coords);
    let distanceKm = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      distanceKm += haversineKm(coords[i], coords[i + 1]);
    }
    // Average comfortable city walking speed ~4.5 km/h (with minor intersection buffer)
    const durationMin = Math.max(3, Math.round((distanceKm / 4.5) * 60 + 1));

    // Neutral baseline 70 / 100 — clamped to 10..98 (never claim 100% guaranteed safe)
    let score = 70;
    const factors = [];
    let riskCount = 0;
    let safeCount = 0;

    for (const r of reports) {
      const meta = CATEGORY_META[r.category];
      if (!meta) continue;
      const distMeters = distanceToPolylineMeters([r.lat, r.lng], coords);
      if (distMeters <= 180) {
        const delta = r.status === "verified" ? meta.verifiedDelta : meta.pendingDelta;
        score += delta;
        if (delta > 0) safeCount += 1;
        else riskCount += 1;

        factors.push({
          id: r.id,
          title: r.locationName,
          category: r.category,
          severity: meta.severity,
          delta,
          distanceMeters: Math.round(distMeters),
          status: r.status,
          isSample: r.isSample
        });
      }
    }

    score = Math.max(10, Math.min(98, Math.round(score)));
    factors.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    // Build readable route label from notable streets
    const uniqueStreets = [...new Set(pathResult.streets)].slice(0, 2);
    const name = uniqueStreets.length ? `Via ${uniqueStreets.join(" & ")}` : "Direct Path";

    return {
      name,
      pathNodes: pathResult.pathNodes,
      coords,
      distanceKm,
      durationMin,
      score,
      factors,
      riskCount,
      safeCount
    };
  }

  /**
   * Compute both Fastest (shortest distance) and Safest Suggested routes
   * between any two landmarks using live community reports.
   */
  function computeRouteComparison(startInput, endInput, reports) {
    const startName = resolveLandmark(startInput) || "College";
    let endName = resolveLandmark(endInput) || "PG / Hostel";
    if (startName === endName) {
      endName = startName === "College" ? "PG / Hostel" : "College";
    }

    const adj = buildAdjacency(reports);
    const fastPath = runDijkstra(adj, startName, endName, "distKm");
    const safePath = runDijkstra(adj, startName, endName, "safeWeight");

    if (!fastPath || !safePath) {
      throw new Error("Could not calculate a route between those locations.");
    }

    const fastest = scoreRoute(fastPath, reports);
    let safest = scoreRoute(safePath, reports);

    // Ensure the UI clearly notes when both criteria choose the same path
    const sameRoute = fastest.pathNodes.join("|") === safest.pathNodes.join("|");

    return {
      startLabel: startName,
      endLabel: endName,
      fastest,
      safest,
      sameRoute,
      usedFallbackNames: !resolveLandmark(startInput) || !resolveLandmark(endInput)
    };
  }

  /** Escape untrusted text before placing inside Leaflet popup HTML. */
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** Initialize Leaflet map with OpenStreetMap tiles and graceful error fallback. */
  function initMap({ onPickLocation }) {
    onMapPickCallback = onPickLocation;
    const container = document.getElementById("shesafe-map");
    if (!container) return false;

    if (typeof window.L === "undefined") {
      document.getElementById("map-fallback")?.classList.remove("hidden");
      return false;
    }

    map = L.map("shesafe-map", {
      center: [12.9735, 77.6058],
      zoom: 15,
      scrollWheelZoom: true
    });

    const tiles = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });

    tiles.on("tileerror", () => {
      tileErrorCount += 1;
      if (tileErrorCount >= 4) {
        document.getElementById("map-fallback")?.classList.remove("hidden");
      }
    });
    tiles.on("tileload", () => {
      document.getElementById("map-fallback")?.classList.add("hidden");
    });

    tiles.addTo(map);

    routeLayer = L.layerGroup().addTo(map);
    reportLayer = L.layerGroup().addTo(map);
    landmarkLayer = L.layerGroup().addTo(map);

    // Clicking anywhere on the map selects coordinates for reporting
    map.on("click", (ev) => {
      const { lat, lng } = ev.latlng;
      setPickedLocation(lat, lng, pickMode);
      if (typeof onMapPickCallback === "function") {
        onMapPickCallback(lat, lng, pickMode);
      }
    });

    return true;
  }

  /** Place or move a temporary pin marking the coordinate the user clicked. */
  function setPickedLocation(lat, lng, openPopup = false) {
    if (!map) return;
    if (pickedPin) {
      pickedPin.setLatLng([lat, lng]);
    } else {
      pickedPin = L.circleMarker([lat, lng], {
        radius: 9,
        color: "#3b185f",
        fillColor: "#ec4899",
        fillOpacity: 0.9,
        weight: 3
      }).addTo(map);
    }
    pickedPin.bindPopup(
      `<div class="popup-box">
        <span class="popup-tag caution">Selected Location</span>
        <h4>Ready to Report</h4>
        <p>${lat.toFixed(5)}, ${lng.toFixed(5)}</p>
        <div class="popup-meta">Coordinates filled into the Report an Area form below.</div>
      </div>`
    );
    if (openPopup) pickedPin.openPopup();
  }

  /** Toggle cursor mode when user clicks "+ Click Map to Report". */
  function setPickMode(enabled) {
    pickMode = Boolean(enabled);
    const el = document.getElementById("shesafe-map");
    if (el) el.classList.toggle("pick-cursor", pickMode);
  }

  /** Render color-coded safety markers filtered by active toolbar chip. */
  function renderMarkers(reports, filter) {
    allReports = reports;
    if (filter) activeFilter = filter;
    if (!reportLayer || typeof window.L === "undefined") return;

    reportLayer.clearLayers();

    for (const r of allReports) {
      const meta = CATEGORY_META[r.category] || { severity: "caution", color: "yellow", icon: "!" };
      if (activeFilter !== "all" && meta.severity !== activeFilter) continue;

      const isPending = r.status === "pending_review";
      const icon = L.divIcon({
        className: "",
        html: `<div class="custom-marker-pin marker-${meta.color}${isPending ? " marker-pending" : ""}"><span>${meta.icon}</span></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 30],
        popupAnchor: [0, -28]
      });

      const marker = L.marker([r.lat, r.lng], { icon });

      // Respect sensitive flag: redact detailed text in public popup
      const publicDesc = r.sensitive && !r.isSample
        ? "Sensitive safety report submitted by the community. Exact details are protected pending moderation review."
        : r.description;

      const statusText = r.isSample
        ? "Fictional Sample Data"
        : r.status === "verified"
          ? "Verified Community Report"
          : "Pending Moderation Review";

      marker.bindPopup(`
        <div class="popup-box">
          <span class="popup-tag ${meta.severity}">${escapeHtml(r.category)}</span>
          <h4>${escapeHtml(r.locationName)}</h4>
          <p>${escapeHtml(publicDesc)}</p>
          <div class="popup-meta">
            <strong>Status:</strong> ${escapeHtml(statusText)}<br/>
            <strong>Area:</strong> ${escapeHtml(r.area || "Campus Corridor")}
          </div>
        </div>
      `);

      marker.addTo(reportLayer);
    }
  }

  /** Draw Fastest (Red Dashed) and Safest (Green Solid) routes and landmark labels. */
  function renderComparison(comparison) {
    if (!routeLayer || !landmarkLayer || typeof window.L === "undefined") return;
    routeLayer.clearLayers();
    landmarkLayer.clearLayers();

    const fastLine = L.polyline(comparison.fastest.coords, {
      color: "#ef4444",
      weight: 5,
      opacity: 0.9,
      dashArray: "10 8",
      lineJoin: "round"
    }).bindPopup(`
      <div class="popup-box">
        <span class="popup-tag risk">Route 1 · Fastest</span>
        <h4>${escapeHtml(comparison.fastest.name)}</h4>
        <p>${comparison.fastest.distanceKm.toFixed(2)} km · ${comparison.fastest.durationMin} min · Safety Score ${comparison.fastest.score}/100</p>
      </div>
    `);

    const safeLine = L.polyline(comparison.safest.coords, {
      color: "#16a34a",
      weight: 6.5,
      opacity: 0.94,
      lineJoin: "round"
    }).bindPopup(`
      <div class="popup-box">
        <span class="popup-tag safe">Route 2 · Safest Suggested</span>
        <h4>${escapeHtml(comparison.safest.name)}</h4>
        <p>${comparison.safest.distanceKm.toFixed(2)} km · ${comparison.safest.durationMin} min · Safety Score ${comparison.safest.score}/100</p>
      </div>
    `);

    fastLine.addTo(routeLayer);
    safeLine.addTo(routeLayer);

    // Draw landmark chips (Start = dark purple, End = pink, others = subtle label)
    Object.entries(NODES).forEach(([name, info]) => {
      if (!info.isLandmark) return;
      let cls = "node-pin node-pin-mid";
      let text = name;
      if (name === comparison.startLabel) {
        cls = "node-pin node-pin-start";
        text = `Start: ${name}`;
      } else if (name === comparison.endLabel) {
        cls = "node-pin node-pin-end";
        text = `End: ${name}`;
      }

      const labelIcon = L.divIcon({
        className: "",
        html: `<div class="${cls}">${escapeHtml(text)}</div>`,
        iconSize: null,
        iconAnchor: [40, 14]
      });
      L.marker(info.coords, { icon: labelIcon, interactive: false }).addTo(landmarkLayer);
    });

    fitActiveRoutes();
  }

  /** Zoom map bounds cleanly to both routes. */
  function fitActiveRoutes() {
    if (!map || !routeLayer) return;
    const layers = routeLayer.getLayers();
    if (!layers.length) return;
    const bounds = L.featureGroup(layers).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.24));
    }
  }

  function getCenter() {
    if (!map) return { lat: 12.9735, lng: 77.6058 };
    const c = map.getCenter();
    return { lat: c.lat, lng: c.lng };
  }

  function focusReport(report) {
    if (!map) return;
    map.setView([report.lat, report.lng], 16, { animate: true });
  }

  window.SheSafeMap = {
    CATEGORY_META,
    NODES,
    initMap,
    setPickedLocation,
    setPickMode,
    renderMarkers,
    renderComparison,
    fitActiveRoutes,
    computeRouteComparison,
    getCenter,
    focusReport,
    resolveLandmark
  };
})();
