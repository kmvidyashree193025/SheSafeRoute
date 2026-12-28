/**
 * script.js
 * Main application controller for SheSafe Route – Not Just SOS.
 * Coordinates navigation, real browser GPS geolocation, Nominatim geocoding,
 * route comparison UI, report submission, safety dashboard visualizations,
 * and optional Firebase Authentication modal.
 */

import {
  ALLOWED_CATEGORIES,
  CATEGORY_META,
  initFirebaseService,
  subscribeToReports,
  saveSafetyReport,
  toggleReportVerification,
  subscribeToAuth,
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  signOutUser
} from './firebase.js';

import {
  initMaps,
  setMapPickMode,
  setUserLocationMarker,
  renderSafetyMarkers,
  focusReportMarker,
  geocodeLocation,
  reverseGeocode,
  computeAndRenderRoutes,
  highlightRoute,
  refreshMapLayout
} from './map.js';

// Application State
let allReports = [];
let activeMarkerFilter = 'all';
let activeRouteContext = {
  start: null,
  end: null
};
let pickedStartCoords = null;
let pickedEndCoords = null;
let authMode = 'signin'; // 'signin' | 'signup'
let mapReady = false;

// Cached DOM References
const els = {
  navToggle: document.getElementById('nav-toggle'),
  navMenu: document.getElementById('nav-menu'),
  navLinks: document.querySelectorAll('.nav-link'),
  storageBadge: document.getElementById('storage-mode-badge'),

  routeSearchForm: document.getElementById('route-search-form'),
  startInput: document.getElementById('start-input'),
  endInput: document.getElementById('end-input'),
  swapBtn: document.getElementById('swap-locations-btn'),
  useGpsBtn: document.getElementById('use-gps-btn'),
  useGpsLinkBtn: document.getElementById('use-gps-link-btn'),
  pickStartBtn: document.getElementById('pick-start-map-btn'),
  pickEndBtn: document.getElementById('pick-end-map-btn'),
  centerGpsBtn: document.getElementById('center-gps-btn'),
  searchStatus: document.getElementById('search-status'),

  mapReportModeBtn: document.getElementById('map-report-mode-btn'),
  mapStatusBanner: document.getElementById('map-status-banner'),
  mapStatusBannerText: document.getElementById('map-status-banner-text'),
  retryGpsBtn: document.getElementById('retry-gps-btn'),
  mapModeBanner: document.getElementById('map-mode-banner'),
  mapModeBannerText: document.getElementById('map-mode-banner-text'),
  cancelMapPickBtn: document.getElementById('cancel-map-pick-btn'),
  filterPills: document.querySelectorAll('.filter-pill'),

  // Comparison & Preview UI
  previewRouteHeading: document.getElementById('preview-route-heading'),
  previewFastMeta: document.getElementById('preview-fast-meta'),
  previewFastScore: document.getElementById('preview-fast-score'),
  previewSafeMeta: document.getElementById('preview-safe-meta'),
  previewSafeScore: document.getElementById('preview-safe-score'),
  routePairLabel: document.getElementById('route-pair-label'),
  fastestName: document.getElementById('fastest-route-name'),
  fastestScoreNum: document.getElementById('fastest-score-num'),
  fastestScoreBadge: document.getElementById('fastest-score-badge'),
  fastestDist: document.getElementById('fastest-distance'),
  fastestDur: document.getElementById('fastest-duration'),
  fastestRisks: document.getElementById('fastest-risks-count'),
  fastestSummary: document.getElementById('fastest-summary'),
  focusFastestBtn: document.getElementById('focus-fastest-btn'),

  safestName: document.getElementById('safest-route-name'),
  safestScoreNum: document.getElementById('safest-score-num'),
  safestScoreBadge: document.getElementById('safest-score-badge'),
  safestScoreInline: document.getElementById('safest-score-inline'),
  safestDist: document.getElementById('safest-distance'),
  safestDur: document.getElementById('safest-duration'),
  safestSafeCount: document.getElementById('safest-safe-count'),
  safestBreakdownList: document.getElementById('safest-breakdown-list'),
  focusSafestBtn: document.getElementById('focus-safest-btn'),

  // Report Form
  reportForm: document.getElementById('report-form'),
  reportLocationName: document.getElementById('report-location-name'),
  reportAreaName: document.getElementById('report-area-name'),
  reportCategory: document.getElementById('report-category'),
  reportDesc: document.getElementById('report-description'),
  descCharCount: document.getElementById('desc-char-count'),
  reportLat: document.getElementById('report-lat'),
  reportLng: document.getElementById('report-lng'),
  pickReportLocBtn: document.getElementById('pick-report-location-btn'),
  pickedLocationHint: document.getElementById('picked-location-hint'),
  reportFeedback: document.getElementById('report-feedback'),

  // Dashboard
  dashboardFilter: document.getElementById('dashboard-data-filter'),
  kpiTotal: document.getElementById('kpi-total'),
  kpiTotalSub: document.getElementById('kpi-total-sub'),
  kpiSafe: document.getElementById('kpi-safe'),
  kpiRisk: document.getElementById('kpi-risk'),
  kpiCaution: document.getElementById('kpi-caution'),
  categoryBarChart: document.getElementById('category-bar-chart'),
  safetyDonutSvg: document.getElementById('safety-donut-svg'),
  donutSafePct: document.getElementById('donut-safe-pct'),
  donutLegend: document.getElementById('donut-legend'),
  areaSummaryTbody: document.getElementById('area-summary-tbody'),
  recentReportsList: document.getElementById('recent-reports-list'),
  recentCountBadge: document.getElementById('recent-count-badge'),

  // Auth Modal
  authOpenBtn: document.getElementById('auth-open-btn'),
  authBtnLabel: document.getElementById('auth-btn-label'),
  reportSigninTrigger: document.getElementById('report-signin-trigger'),
  authModal: document.getElementById('auth-modal'),
  authCloseBtn: document.getElementById('auth-close-btn'),
  authTabs: document.querySelectorAll('.auth-tab'),
  authForm: document.getElementById('auth-form'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  googleSigninBtn: document.getElementById('google-signin-btn'),
  authFeedback: document.getElementById('auth-feedback'),
  authSignedInView: document.getElementById('auth-signed-in-view'),
  authUserEmail: document.getElementById('auth-user-email'),
  signoutBtn: document.getElementById('signout-btn')
};

/* ==========================================================================
   Initialization
   ========================================================================== */

function bootstrap() {
  const storageInfo = initFirebaseService();
  if (els.storageBadge) {
    els.storageBadge.textContent = storageInfo.label;
  }

  mapReady = initMaps({
    onMapPick: handleMapPickedCoordinate,
    onPopupQuickAction: handleMapQuickAction,
    onMapError: (message) => showMapStatusBanner(message, 'error', false)
  });

  bindNavigationEvents();
  bindSearchAndMapEvents();
  bindReportFormEvents();
  bindDashboardEvents();
  bindAuthEvents();

  subscribeToReports((reports) => {
    allReports = reports;
    if (mapReady) {
      renderSafetyMarkers(allReports, activeMarkerFilter);
    }
    renderDashboard();
    if (activeRouteContext.start && activeRouteContext.end) {
      runActiveRouteCalculation(false);
    }
  });

  subscribeToAuth((user) => {
    updateAuthUI(user);
  });

  window.addEventListener('resize', () => refreshMapLayout());

  // Automatically request browser GPS location on load when available
  if (mapReady) {
    detectUserLocation({ autoSetStart: true, panMap: true, silentOnInit: false });
  }
}

/* ==========================================================================
   Navigation & UI Helpers
   ========================================================================== */

function bindNavigationEvents() {
  els.navToggle?.addEventListener('click', () => {
    const isOpen = els.navMenu.classList.toggle('open');
    els.navToggle.setAttribute('aria-expanded', String(isOpen));
  });

  els.navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      els.navLinks.forEach((l) => l.classList.remove('active'));
      link.classList.add('active');
      els.navMenu.classList.remove('open');
      els.navToggle.setAttribute('aria-expanded', 'false');
    });
  });
}

function showFeedback(targetEl, message, type = 'info') {
  if (!targetEl) return;
  targetEl.textContent = message;
  targetEl.className = `form-feedback ${type}`;
  targetEl.classList.remove('hidden');
}

function showMapStatusBanner(message, type = 'info', showRetry = true) {
  if (!els.mapStatusBanner || !els.mapStatusBannerText) return;
  els.mapStatusBannerText.textContent = message;
  els.mapStatusBanner.className = `map-status-banner ${type}`;
  els.mapStatusBanner.classList.remove('hidden');
  if (els.retryGpsBtn) {
    els.retryGpsBtn.classList.toggle('hidden', !showRetry);
  }
}

function hideMapStatusBanner() {
  els.mapStatusBanner?.classList.add('hidden');
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = String(value || '');
  return div.innerHTML;
}

function getSelectedTimeContext() {
  const checked = document.querySelector('input[name="timeContext"]:checked');
  return checked ? checked.value : 'night';
}

/* ==========================================================================
   Browser Geolocation (Real GPS)
   ========================================================================== */

function detectUserLocation({ autoSetStart = false, panMap = true } = {}) {
  if (!navigator.geolocation) {
    const msg = 'Geolocation is not supported by this browser. Search an address or click the map to pick locations.';
    els.searchStatus.textContent = msg;
    showMapStatusBanner(msg, 'warning', false);
    return;
  }

  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    const msg = 'GPS requires HTTPS. Please open this site over HTTPS or pick a location manually on the map.';
    els.searchStatus.textContent = msg;
    showMapStatusBanner(msg, 'warning', false);
    return;
  }

  els.searchStatus.textContent = 'Requesting your current GPS location...';
  showMapStatusBanner('Detecting your current location via GPS...', 'info', false);

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      hideMapStatusBanner();

      setUserLocationMarker(latitude, longitude, accuracy, {
        panMap: panMap && !(activeRouteContext.start && activeRouteContext.end),
        onUseAsStart: (lat, lng) => applyGpsAsStart(lat, lng)
      });

      const resolved = await reverseGeocode(latitude, longitude);
      const areaTitle = resolved?.shortName || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
      if (els.previewRouteHeading && !activeRouteContext.end) {
        els.previewRouteHeading.textContent = `Live Map: ${areaTitle}`;
      }

      if (autoSetStart && (!els.startInput.value.trim() || els.startInput.value === 'My Current Location')) {
        applyGpsAsStart(latitude, longitude, resolved?.shortName);
      } else {
        els.searchStatus.textContent = `Current location detected near ${areaTitle}.`;
      }
    },
    (err) => {
      let msg = 'Unable to detect your GPS location. You can search any street/landmark or click the map.';
      if (err.code === err.PERMISSION_DENIED) {
        msg = 'Location permission was denied. Allow location access or enter/pick a starting location manually.';
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        msg = 'GPS location is currently unavailable on this device. Search an address or click the map to choose.';
      } else if (err.code === err.TIMEOUT) {
        msg = 'GPS location request timed out. Click "Retry GPS" or enter a location manually.';
      }
      els.searchStatus.textContent = msg;
      showMapStatusBanner(msg, 'warning', true);
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 60000
    }
  );
}

function applyGpsAsStart(lat, lng, readableName = null) {
  const display = readableName || `Current GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  pickedStartCoords = {
    name: readableName || 'My Current Location',
    displayName: display,
    lat,
    lng
  };
  els.startInput.value = readableName || 'My Current Location';
  els.searchStatus.textContent = `Starting location set to ${display}. Enter a destination and click "Find Safe Routes".`;
}

/* ==========================================================================
   Search, Map Pick Modes & Route Comparison
   ========================================================================== */

function activatePickMode(mode, labelText) {
  setMapPickMode(mode);
  els.mapModeBannerText.textContent = labelText;
  els.mapModeBanner.classList.remove('hidden');
  els.mapReportModeBtn?.setAttribute('aria-pressed', mode === 'report' ? 'true' : 'false');
  document.getElementById('explore-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clearPickMode() {
  setMapPickMode(null);
  els.mapModeBanner.classList.add('hidden');
  els.mapReportModeBtn?.setAttribute('aria-pressed', 'false');
}

async function handleMapPickedCoordinate(mode, lat, lng) {
  clearPickMode();
  const formatted = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (mode === 'report') {
    await fillReportCoordinates(lat, lng);
    document.getElementById('report-area')?.scrollIntoView({ behavior: 'smooth' });
  } else if (mode === 'start') {
    const resolved = await reverseGeocode(lat, lng);
    const label = resolved?.shortName || `Pinned Start (${formatted})`;
    pickedStartCoords = { name: label, displayName: label, lat, lng };
    els.startInput.value = label;
    els.searchStatus.textContent = `Starting location set to ${label}. Enter destination and click "Find Safe Routes".`;
  } else if (mode === 'end') {
    const resolved = await reverseGeocode(lat, lng);
    const label = resolved?.shortName || `Pinned Destination (${formatted})`;
    pickedEndCoords = { name: label, displayName: label, lat, lng };
    els.endInput.value = label;
    els.searchStatus.textContent = `Destination set to ${label}. Click "Find Safe Routes".`;
  }
}

async function handleMapQuickAction(action, lat, lng) {
  const formatted = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  if (action === 'report') {
    await fillReportCoordinates(lat, lng);
    document.getElementById('report-area')?.scrollIntoView({ behavior: 'smooth' });
  } else if (action === 'start') {
    const resolved = await reverseGeocode(lat, lng);
    const label = resolved?.shortName || `Pinned Start (${formatted})`;
    pickedStartCoords = { name: label, displayName: label, lat, lng };
    els.startInput.value = label;
    els.searchStatus.textContent = `Starting point updated to ${label}.`;
  } else if (action === 'end') {
    const resolved = await reverseGeocode(lat, lng);
    const label = resolved?.shortName || `Pinned Destination (${formatted})`;
    pickedEndCoords = { name: label, displayName: label, lat, lng };
    els.endInput.value = label;
    els.searchStatus.textContent = `Destination updated to ${label}.`;
  }
}

async function fillReportCoordinates(lat, lng) {
  els.reportLat.value = lat.toFixed(6);
  els.reportLng.value = lng.toFixed(6);
  els.pickedLocationHint.textContent = `Selected map coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  const resolved = await reverseGeocode(lat, lng);
  if (resolved) {
    if (!els.reportAreaName.value.trim() && resolved.areaName) {
      els.reportAreaName.value = resolved.areaName;
    }
    if (!els.reportLocationName.value.trim() && resolved.shortName) {
      els.reportLocationName.value = resolved.shortName;
    }
  }
}

function bindSearchAndMapEvents() {
  els.startInput?.addEventListener('input', () => {
    pickedStartCoords = null;
  });
  els.endInput?.addEventListener('input', () => {
    pickedEndCoords = null;
  });

  els.swapBtn?.addEventListener('click', () => {
    const tempVal = els.startInput.value;
    els.startInput.value = els.endInput.value;
    els.endInput.value = tempVal;

    const tempCoords = pickedStartCoords;
    pickedStartCoords = pickedEndCoords;
    pickedEndCoords = tempCoords;
  });

  const handleGpsRequest = () => detectUserLocation({ autoSetStart: true, panMap: true });
  els.useGpsBtn?.addEventListener('click', handleGpsRequest);
  els.useGpsLinkBtn?.addEventListener('click', handleGpsRequest);
  els.centerGpsBtn?.addEventListener('click', () => detectUserLocation({ autoSetStart: false, panMap: true }));
  els.retryGpsBtn?.addEventListener('click', handleGpsRequest);

  els.pickStartBtn?.addEventListener('click', () =>
    activatePickMode('start', 'Click anywhere on the map to set your Starting Location.')
  );
  els.pickEndBtn?.addEventListener('click', () =>
    activatePickMode('end', 'Click anywhere on the map to set your Destination.')
  );
  els.mapReportModeBtn?.addEventListener('click', () =>
    activatePickMode('report', 'Click anywhere on the map to log a safety report at that spot.')
  );
  els.pickReportLocBtn?.addEventListener('click', () =>
    activatePickMode('report', 'Click anywhere on the map to choose the report coordinates.')
  );
  els.cancelMapPickBtn?.addEventListener('click', clearPickMode);

  els.filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      els.filterPills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      activeMarkerFilter = pill.dataset.filter || 'all';
      renderSafetyMarkers(allReports, activeMarkerFilter);
    });
  });

  document.querySelectorAll('input[name="timeContext"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (activeRouteContext.start && activeRouteContext.end) {
        runActiveRouteCalculation(false);
      }
    });
  });

  els.routeSearchForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const startText = els.startInput.value.trim();
    const endText = els.endInput.value.trim();

    if (!startText || !endText) {
      els.searchStatus.textContent = 'Please enter both a Starting Location and a Destination (or use GPS / map pins).';
      return;
    }

    if (!mapReady) {
      els.searchStatus.textContent = 'Map could not load yet. Please refresh the page and check your connection.';
      return;
    }

    els.searchStatus.textContent = 'Finding real street routes and evaluating safety reports...';

    try {
      const startLoc = pickedStartCoords || (await geocodeLocation(startText));
      const endLoc = pickedEndCoords || (await geocodeLocation(endText));

      pickedStartCoords = startLoc;
      pickedEndCoords = endLoc;

      activeRouteContext = {
        start: startLoc,
        end: endLoc
      };

      await runActiveRouteCalculation(true);
    } catch (err) {
      els.searchStatus.textContent = err.message || 'Unable to find those locations. Try adding a city name or picking points on the map.';
    }
  });

  els.focusFastestBtn?.addEventListener('click', () => highlightRoute('fastest'));
  els.focusSafestBtn?.addEventListener('click', () => highlightRoute('safest'));
}

/**
 * Runs route comparison on the current activeRouteContext and updates UI cards.
 */
async function runActiveRouteCalculation(scrollToMap = false) {
  if (!activeRouteContext.start || !activeRouteContext.end || !mapReady) return;

  const result = await computeAndRenderRoutes({
    start: activeRouteContext.start,
    end: activeRouteContext.end,
    reports: allReports,
    timeContext: getSelectedTimeContext()
  });

  updateComparisonCards(result);

  if (result.usedFallback) {
    els.searchStatus.textContent = `Routing server unavailable — showing estimated coordinate comparison for ${activeRouteContext.start.name} → ${activeRouteContext.end.name}.`;
  } else {
    els.searchStatus.textContent = `Showing real street route comparison for ${activeRouteContext.start.name} → ${activeRouteContext.end.name}.`;
  }

  if (scrollToMap) {
    document.getElementById('explore-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/**
 * Populates the Fastest vs Safest comparison cards and Hero Preview metrics.
 */
function updateComparisonCards({ fastest, safest }) {
  const pairLabel = `${activeRouteContext.start.name} → ${activeRouteContext.end.name}`;
  els.routePairLabel.textContent = pairLabel;
  if (els.previewRouteHeading) {
    els.previewRouteHeading.textContent = pairLabel;
  }

  els.focusFastestBtn.disabled = false;
  els.focusSafestBtn.disabled = false;

  els.previewFastMeta.textContent = `${fastest.distanceKm} km • ${fastest.durationMin} min`;
  els.previewFastScore.textContent = `Safety Score: ${fastest.score} / 100`;
  els.previewSafeMeta.textContent = `${safest.distanceKm} km • ${safest.durationMin} min`;
  els.previewSafeScore.textContent = `Safety Score: ${safest.score} / 100`;

  els.fastestName.textContent = fastest.name || 'Shortest Street Path';
  els.fastestScoreNum.textContent = String(fastest.score);
  els.fastestScoreBadge.className = `score-badge ${fastest.score >= 70 ? 'score-high' : fastest.score >= 50 ? 'score-mid' : 'score-low'}`;
  els.fastestDist.textContent = `${fastest.distanceKm} km`;
  els.fastestDur.textContent = `${fastest.durationMin} min`;
  els.fastestRisks.textContent = `${fastest.riskCount + fastest.cautionCount} alerts`;

  const fastestWarnings = fastest.nearbyReports
    .filter((item) => item.delta < 0)
    .map((item) => `${item.report.category} (${item.report.locationName})`);

  els.fastestSummary.textContent =
    fastestWarnings.length > 0
      ? `Passes near ${fastestWarnings.length} caution/risk report(s): ${fastestWarnings.join(', ')}.`
      : 'Shortest street path with no negative safety reports currently logged within 210m.';

  els.safestName.textContent = safest.name || 'Safest Suggested Route';
  els.safestScoreNum.textContent = String(safest.score);
  els.safestScoreInline.textContent = String(safest.score);
  els.safestScoreBadge.className = `score-badge ${safest.score >= 70 ? 'score-high' : safest.score >= 50 ? 'score-mid' : 'score-low'}`;
  els.safestDist.textContent = `${safest.distanceKm} km`;
  els.safestDur.textContent = `${safest.durationMin} min`;
  els.safestSafeCount.textContent = `${safest.safeCount} spots`;

  els.safestBreakdownList.innerHTML = '';
  safest.breakdown.forEach((line) => {
    const li = document.createElement('li');
    li.textContent = line;
    els.safestBreakdownList.appendChild(li);
  });
}

/* ==========================================================================
   Report an Area Submission
   ========================================================================== */

function bindReportFormEvents() {
  els.reportDesc?.addEventListener('input', () => {
    els.descCharCount.textContent = String(els.reportDesc.value.length);
  });

  els.reportForm?.addEventListener('reset', () => {
    els.descCharCount.textContent = '0';
    els.reportFeedback.classList.add('hidden');
    els.pickedLocationHint.textContent =
      'Click "Pick on Map" or click directly on the map above to auto-fill coordinates.';
  });

  els.reportForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.reportFeedback.classList.add('hidden');

    try {
      const saved = await saveSafetyReport({
        locationName: els.reportLocationName.value,
        areaName: els.reportAreaName.value,
        category: els.reportCategory.value,
        description: els.reportDesc.value,
        lat: els.reportLat.value,
        lng: els.reportLng.value
      });

      els.reportForm.reset();
      els.descCharCount.textContent = '0';
      els.pickedLocationHint.textContent =
        'Report saved! Click "Pick on Map" or click the map to select another location.';

      showFeedback(
        els.reportFeedback,
        `Thank you! Your report for "${saved.locationName}" was saved with Unverified status pending review and added to the map & safety scoring.`,
        'success'
      );

      setTimeout(() => {
        focusReportMarker(saved.id);
      }, 250);
    } catch (err) {
      showFeedback(els.reportFeedback, err.message || 'Could not submit report.', 'error');
    }
  });
}

/* ==========================================================================
   Safety Dashboard Charts & Statistics
   ========================================================================== */

function bindDashboardEvents() {
  els.dashboardFilter?.addEventListener('change', () => renderDashboard());
}

function renderDashboard() {
  const filterMode = els.dashboardFilter?.value || 'all';
  const filtered = allReports.filter((r) => {
    if (filterMode === 'verified') return Boolean(r.isVerified);
    if (filterMode === 'unverified') return !r.isVerified;
    return true;
  });

  let safeTotal = 0;
  let riskTotal = 0;
  let cautionTotal = 0;
  const categoryCounts = Object.fromEntries(ALLOWED_CATEGORIES.map((c) => [c, 0]));
  const areaMap = new Map();

  filtered.forEach((report) => {
    const meta = CATEGORY_META[report.category];
    if (!meta) return;

    categoryCounts[report.category] = (categoryCounts[report.category] || 0) + 1;

    if (meta.group === 'safe') safeTotal += 1;
    else if (meta.group === 'risk') riskTotal += 1;
    else cautionTotal += 1;

    const areaKey = report.areaName || 'Unspecified Area';
    if (!areaMap.has(areaKey)) {
      areaMap.set(areaKey, { safe: 0, caution: 0, risk: 0 });
    }
    areaMap.get(areaKey)[meta.group] += 1;
  });

  els.kpiTotal.textContent = String(filtered.length);
  els.kpiTotalSub.textContent =
    filtered.length === 0
      ? 'No community reports yet — click the map to add one'
      : `Showing ${filtered.length} community report(s)`;
  els.kpiSafe.textContent = String(safeTotal);
  els.kpiRisk.textContent = String(riskTotal);
  els.kpiCaution.textContent = String(cautionTotal);

  renderCategoryBarChart(categoryCounts);
  renderSafetyDonut(safeTotal, cautionTotal, riskTotal);
  renderAreaTable(areaMap);
  renderRecentReports(filtered);
}

function renderCategoryBarChart(categoryCounts) {
  const maxVal = Math.max(1, ...Object.values(categoryCounts));
  els.categoryBarChart.innerHTML = '';

  ALLOWED_CATEGORIES.forEach((cat) => {
    const count = categoryCounts[cat] || 0;
    const meta = CATEGORY_META[cat];
    const color =
      meta.markerColor === 'red'
        ? '#ef4444'
        : meta.markerColor === 'yellow'
        ? '#f59e0b'
        : '#10b981';

    const pct = Math.round((count / maxVal) * 100);
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `
      <span class="bar-label" title="${escapeHtml(cat)}">${escapeHtml(cat)}</span>
      <div class="bar-track">
        <div class="bar-fill" style="width:${pct}%; background:${color};"></div>
      </div>
      <span class="bar-count">${count}</span>
    `;
    els.categoryBarChart.appendChild(row);
  });
}

function renderSafetyDonut(safe, caution, risk) {
  const total = safe + caution + risk;
  const safePct = total ? Math.round((safe / total) * 100) : 0;
  els.donutSafePct.textContent = `${safePct}%`;

  const radius = 58;
  const circumference = 2 * Math.PI * radius;

  els.safetyDonutSvg.innerHTML = `
    <circle cx="80" cy="80" r="${radius}" fill="none" stroke="#eee6f3" stroke-width="22"></circle>
  `;

  if (total > 0) {
    const segments = [
      { value: safe, color: '#10b981' },
      { value: caution, color: '#f59e0b' },
      { value: risk, color: '#ef4444' }
    ];

    let offset = 0;
    segments.forEach((seg) => {
      if (seg.value === 0) return;
      const segLen = (seg.value / total) * circumference;
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', '80');
      circle.setAttribute('cy', '80');
      circle.setAttribute('r', String(radius));
      circle.setAttribute('fill', 'none');
      circle.setAttribute('stroke', seg.color);
      circle.setAttribute('stroke-width', '22');
      circle.setAttribute('stroke-dasharray', `${segLen} ${circumference - segLen}`);
      circle.setAttribute('stroke-dashoffset', String(-offset));
      els.safetyDonutSvg.appendChild(circle);
      offset += segLen;
    });
  }

  els.donutLegend.innerHTML = `
    <span><span class="legend-dot dot-green"></span> Safe (${safe})</span>
    <span><span class="legend-dot dot-yellow"></span> Poor Lighting (${caution})</span>
    <span><span class="legend-dot dot-red"></span> Risk (${risk})</span>
  `;
}

function renderAreaTable(areaMap) {
  els.areaSummaryTbody.innerHTML = '';

  if (areaMap.size === 0) {
    els.areaSummaryTbody.innerHTML = '<tr><td colspan="5">No community reports logged yet. Click the map to report an area.</td></tr>';
    return;
  }

  areaMap.forEach((counts, areaName) => {
    const net = counts.safe - (counts.risk * 1.5 + counts.caution * 0.8);
    const statusBadge =
      net >= 1
        ? '<span class="badge badge-green">Mostly Well-Lit / Safe</span>'
        : net >= -0.8
        ? '<span class="badge badge-yellow">Mixed Conditions</span>'
        : '<span class="badge badge-red">Caution Advised</span>';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(areaName)}</strong></td>
      <td>${counts.safe}</td>
      <td>${counts.caution}</td>
      <td>${counts.risk}</td>
      <td>${statusBadge}</td>
    `;
    els.areaSummaryTbody.appendChild(tr);
  });
}

function renderRecentReports(reports) {
  const sorted = [...reports].sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  els.recentCountBadge.textContent = `${sorted.length} items`;
  els.recentReportsList.innerHTML = '';

  if (sorted.length === 0) {
    els.recentReportsList.innerHTML = '<p class="form-helper">No community reports yet. Click any street on the map to add the first safety report.</p>';
    return;
  }

  sorted.forEach((report) => {
    const meta = CATEGORY_META[report.category] || CATEGORY_META['Poor Street Lighting'];
    const catBadgeClass =
      meta.markerColor === 'red'
        ? 'badge-red'
        : meta.markerColor === 'yellow'
        ? 'badge-yellow'
        : 'badge-green';

    const statusBadge = report.isVerified
      ? '<span class="badge badge-green">Reviewed</span>'
      : '<span class="badge badge-neutral">Unverified</span>';

    const dateLabel = report.createdAt
      ? new Date(report.createdAt).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      : 'Just now';

    const item = document.createElement('div');
    item.className = 'recent-item';
    item.innerHTML = `
      <div class="recent-item-top">
        <span class="recent-item-title">${escapeHtml(report.locationName)}</span>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <span class="badge ${catBadgeClass}">${escapeHtml(report.category)}</span>
          ${statusBadge}
        </div>
      </div>
      <p class="recent-item-desc">${escapeHtml(report.description)}</p>
      <div class="recent-item-footer">
        <span>Area: <strong>${escapeHtml(report.areaName)}</strong> &bull; ${escapeHtml(dateLabel)}</span>
        <div class="recent-actions">
          <button type="button" class="btn-link" data-locate="${escapeHtml(report.id)}">Locate on Map</button>
          <button type="button" class="btn-link" data-verify="${escapeHtml(report.id)}" data-next="${!report.isVerified}">
            ${report.isVerified ? 'Mark Unverified' : 'Mark Reviewed'}
          </button>
        </div>
      </div>
    `;

    item.querySelector('[data-locate]')?.addEventListener('click', () => {
      document.getElementById('explore-map')?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => focusReportMarker(report.id), 300);
    });

    item.querySelector('[data-verify]')?.addEventListener('click', async (e) => {
      const nextState = e.currentTarget.dataset.next === 'true';
      await toggleReportVerification(report.id, nextState);
    });

    els.recentReportsList.appendChild(item);
  });
}

/* ==========================================================================
   Optional Firebase Authentication Modal
   ========================================================================== */

function bindAuthEvents() {
  const openModal = () => {
    els.authModal.classList.remove('hidden');
    els.authFeedback.classList.add('hidden');
  };
  const closeModal = () => els.authModal.classList.add('hidden');

  els.authOpenBtn?.addEventListener('click', openModal);
  els.reportSigninTrigger?.addEventListener('click', openModal);
  els.authCloseBtn?.addEventListener('click', closeModal);
  els.authModal?.addEventListener('click', (e) => {
    if (e.target === els.authModal) closeModal();
  });

  els.authTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      els.authTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      authMode = tab.dataset.authTab;
      els.authSubmitBtn.textContent = authMode === 'signup' ? 'Create Account' : 'Sign In';
      els.authFeedback.classList.add('hidden');
    });
  });

  els.authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authFeedback.classList.add('hidden');
    try {
      const email = els.authEmail.value.trim();
      const password = els.authPassword.value;
      if (authMode === 'signup') {
        await signUpWithEmail(email, password);
      } else {
        await signInWithEmail(email, password);
      }
      els.authForm.reset();
      showFeedback(els.authFeedback, 'Signed in successfully!', 'success');
    } catch (err) {
      showFeedback(els.authFeedback, err.message || 'Authentication failed.', 'error');
    }
  });

  els.googleSigninBtn?.addEventListener('click', async () => {
    els.authFeedback.classList.add('hidden');
    try {
      await signInWithGoogle();
    } catch (err) {
      showFeedback(els.authFeedback, err.message, 'error');
    }
  });

  els.signoutBtn?.addEventListener('click', async () => {
    await signOutUser();
  });
}

function updateAuthUI(user) {
  if (user) {
    els.authBtnLabel.textContent = 'Account';
    els.authSignedInView.classList.remove('hidden');
    els.authForm.classList.add('hidden');
    els.authUserEmail.textContent = `${user.email}${user.isDemo ? ' (Local Mode)' : ''}`;
  } else {
    els.authBtnLabel.textContent = 'Sign In';
    els.authSignedInView.classList.add('hidden');
    els.authForm.classList.remove('hidden');
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
