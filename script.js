/**
 * SheSafe Route – Main Application Controller
 * ---------------------------------------------
 * Coordinates UI navigation, route search & comparison rendering, community
 * report validation/submission, live safety dashboard charts, optional
 * Firebase Authentication, and the optional Gemini API companion features.
 */

(function () {
  "use strict";

  const state = {
    reports: [],
    currentComparison: null,
    mapFilter: "all",
    pickMode: false,
    moderatorMode: false,
    authMode: "signin",
    lastSubmitAt: 0
  };

  /** Shorthand DOM selector */
  const $ = (id) => document.getElementById(id);

  /** Escape text safely before inserting into template HTML */
  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** Display non-blocking toast notifications */
  function showToast(message, type = "info") {
    const container = $("toast-container");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 0.25s ease";
      setTimeout(() => toast.remove(), 260);
    }, 3800);
  }

  /** Open / close accessible modal dialogs */
  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove("hidden");
  }
  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.add("hidden");
  }

  /** Refresh storage and Gemini status badges in header & map toolbar */
  function updateStatusBadges() {
    const fbStatus = window.SheSafeFirebase.getStatus();
    const badge = $("storage-mode-badge");
    if (badge) {
      badge.innerHTML = `<span class="dot-status ${fbStatus.connected ? "dot-green" : "dot-amber"}"></span> ${escapeHtml(fbStatus.label)}`;
    }
    const authNote = $("auth-provider-note");
    if (authNote) {
      authNote.textContent = fbStatus.connected
        ? "Connected to Firebase Authentication."
        : "Currently running in Local Demo Mode. Add your Firebase config in firebase.js for real accounts.";
    }

    const aiLabel = $("ai-mode-label");
    const aiDot = $("ai-nav-dot");
    const isLive = window.SheSafeGemini.isLiveConfigured();
    if (aiLabel) aiLabel.textContent = `Mode: ${window.SheSafeGemini.getModeLabel()}`;
    if (aiDot) {
      aiDot.classList.toggle("dot-green", isLive);
      aiDot.classList.toggle("dot-pink", !isLive);
    }
  }

  /** Format ISO timestamp into a short readable date string */
  function formatDate(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    } catch (_e) {
      return "Recently";
    }
  }

  /** Return CSS ring class for a 0–100 safety score */
  function scoreRingClass(score) {
    if (score >= 75) return "score-high";
    if (score >= 50) return "score-mid";
    return "score-low";
  }

  /** Render factor bullets explaining why a route received its score */
  function renderFactorList(containerId, factors) {
    const list = $(containerId);
    if (!list) return;
    if (!factors.length) {
      list.innerHTML = `<li class="factor-caut"><span>No community reports within 180 m of this path (neutral baseline 70).</span><span class="factor-delta">0</span></li>`;
      return;
    }
    list.innerHTML = factors
      .slice(0, 6)
      .map((f) => {
        const cls = f.delta > 0 ? "factor-pos" : f.severity === "caution" ? "factor-caut" : "factor-neg";
        const sign = f.delta > 0 ? "+" : "";
        const pendingBadge = f.status === "pending_review" ? " · pending" : "";
        const sampleBadge = f.isSample ? " · sample" : "";
        return `
          <li class="${cls}">
            <span><strong>${escapeHtml(f.category)}</strong>: ${escapeHtml(f.title)} <small>(${f.distanceMeters} m${pendingBadge}${sampleBadge})</small></span>
            <span class="factor-delta">${sign}${f.delta}</span>
          </li>
        `;
      })
      .join("");
  }

  /**
   * Compute and render Route 1 (Fastest - Red) vs Route 2 (Safest - Green)
   * across hero preview card, map polylines, and comparison side panel.
   */
  function updateRouteComparison(startVal, endVal, { scrollToMap = false } = {}) {
    try {
      const comp = window.SheSafeMap.computeRouteComparison(startVal, endVal, state.reports);
      state.currentComparison = comp;

      // Render on Leaflet map
      window.SheSafeMap.renderComparison(comp);

      const { fastest, safest, startLabel, endLabel, sameRoute, usedFallbackNames } = comp;
      const extraMin = Math.max(0, safest.durationMin - fastest.durationMin);

      // Update Hero Preview metrics (for College -> PG / Hostel or active route)
      if ($("preview-fast-meta")) {
        $("preview-fast-meta").textContent = `${fastest.distanceKm.toFixed(2)} km · ${fastest.durationMin} min`;
        $("preview-fast-score").textContent = `Safety: ${fastest.score}/100`;
        $("preview-safe-meta").textContent = `${safest.distanceKm.toFixed(2)} km · ${safest.durationMin} min`;
        $("preview-safe-score").textContent = `Safety: ${safest.score}/100`;
      }

      // Comparison Header
      $("active-route-title").textContent = `${startLabel} → ${endLabel}`;
      $("route-tradeoff-pill").textContent = sameRoute
        ? "Best balance"
        : extraMin === 0
          ? "Same time · Safer"
          : `+${extraMin} min safer`;

      // Fastest Route card
      $("fast-route-name").textContent = fastest.name;
      $("fast-safety-score").textContent = fastest.score;
      $("fast-score-ring").className = `score-ring ${scoreRingClass(fastest.score)}`;
      $("fast-distance").textContent = `${fastest.distanceKm.toFixed(2)} km`;
      $("fast-time").textContent = `${fastest.durationMin} min`;
      $("fast-alert-count").textContent = `${fastest.riskCount} alert${fastest.riskCount === 1 ? "" : "s"}`;
      $("fast-route-summary").textContent = fastest.riskCount
        ? `Shortest path, but passes ${fastest.riskCount} reported caution/risk area${fastest.riskCount === 1 ? "" : "s"} within 180 m.`
        : "Shortest path with no active caution or risk reports nearby.";
      renderFactorList("fast-factor-list", fastest.factors);

      // Safest Route card
      $("safe-route-name").textContent = safest.name;
      $("safe-safety-score").textContent = safest.score;
      $("safe-score-ring").className = `score-ring ${scoreRingClass(safest.score)}`;
      $("safe-distance").textContent = `${safest.distanceKm.toFixed(2)} km`;
      $("safe-time").textContent = `${safest.durationMin} min`;
      $("safe-anchor-count").textContent = `${safest.safeCount} safe spot${safest.safeCount === 1 ? "" : "s"}`;
      $("safe-score-bar").style.width = `${safest.score}%`;
      $("safe-route-summary").textContent = sameRoute
        ? "The shortest available path is also the highest-scoring route based on current reports."
        : `Scores ${safest.score - fastest.score >= 0 ? "+" : ""}${safest.score - fastest.score} points higher than the fastest route by favoring lit areas and safe anchors.`;
      renderFactorList("safe-factor-list", safest.factors);

      // Clear stale AI briefing whenever route changes
      const aiOut = $("ai-briefing-output");
      if (aiOut) aiOut.classList.add("hidden");

      if (usedFallbackNames) {
        showToast(`Matched demo landmarks: showing ${startLabel} → ${endLabel}.`, "warning");
      }

      if (scrollToMap) {
        $("map-section")?.scrollIntoView({ behavior: "smooth" });
      }
    } catch (err) {
      showToast(err.message || "Could not compare routes.", "error");
    }
  }

  /** Build SVG donut chart for Safe / Caution / Risk breakdown */
  function renderDonutChart(safeCount, cautionCount, riskCount) {
    const svg = $("safety-donut-svg");
    const legend = $("safety-donut-legend");
    if (!svg || !legend) return;

    const total = safeCount + cautionCount + riskCount || 1;
    const radius = 64;
    const circumference = 2 * Math.PI * radius;

    const segments = [
      { label: "Safe Places & Lights", count: safeCount, color: "#16a34a" },
      { label: "Poor Light / Footpath", count: cautionCount, color: "#f59e0b" },
      { label: "Isolated / Harassment", count: riskCount, color: "#ef4444" }
    ];

    let offset = 0;
    const circles = segments
      .map((seg) => {
        const dash = (seg.count / total) * circumference;
        const svgCircle = `<circle cx="90" cy="90" r="${radius}" fill="none" stroke="${seg.color}" stroke-width="24" stroke-dasharray="${dash} ${circumference - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 90 90)" />`;
        offset += dash;
        return svgCircle;
      })
      .join("");

    svg.innerHTML = `
      <circle cx="90" cy="90" r="${radius}" fill="none" stroke="#f1eaf8" stroke-width="24" />
      ${circles}
      <text x="90" y="86" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="24" font-weight="800" fill="#2f124f">${safeCount + cautionCount + riskCount}</text>
      <text x="90" y="106" text-anchor="middle" font-family="Inter, sans-serif" font-size="11" fill="#7f7391">Reports</text>
    `;

    legend.innerHTML = segments
      .map(
        (s) => `
          <div class="donut-legend-item">
            <span><i class="legend-dot" style="background:${s.color}"></i>${escapeHtml(s.label)}</span>
            <strong>${s.count} (${Math.round((s.count / total) * 100)}%)</strong>
          </div>
        `
      )
      .join("");
  }

  /** Render horizontal bar chart by report category */
  function renderCategoryBarChart() {
    const container = $("category-bar-chart");
    if (!container) return;

    const categories = Object.keys(window.SheSafeMap.CATEGORY_META);
    const counts = categories.map((cat) => ({
      cat,
      count: state.reports.filter((r) => r.category === cat).length,
      meta: window.SheSafeMap.CATEGORY_META[cat]
    }));
    const maxCount = Math.max(1, ...counts.map((c) => c.count));

    const colorMap = {
      green: "#16a34a",
      yellow: "#f59e0b",
      red: "#ef4444"
    };

    container.innerHTML = counts
      .map(
        (c) => `
          <div class="bar-row">
            <span class="bar-label" title="${escapeHtml(c.cat)}">${escapeHtml(c.cat)}</span>
            <div class="bar-track">
              <div class="bar-fill" style="width:${(c.count / maxCount) * 100}%; background:${colorMap[c.meta.color]};"></div>
            </div>
            <span class="bar-count">${c.count}</span>
          </div>
        `
      )
      .join("");
  }

  /** Render safety index summary tiles grouped by neighborhood area */
  function renderAreaSummary() {
    const grid = $("area-summary-grid");
    if (!grid) return;

    const groups = {};
    for (const r of state.reports) {
      const area = r.area || "Campus Corridor";
      if (!groups[area]) groups[area] = { safe: 0, risk: 0, score: 70 };
      const meta = window.SheSafeMap.CATEGORY_META[r.category];
      if (!meta) continue;
      const delta = r.status === "verified" ? meta.verifiedDelta : meta.pendingDelta;
      groups[area].score += delta;
      if (meta.severity === "safe") groups[area].safe += 1;
      else groups[area].risk += 1;
    }

    const entries = Object.entries(groups);
    if (!entries.length) {
      grid.innerHTML = `<p class="muted-text">No area summaries available yet.</p>`;
      return;
    }

    grid.innerHTML = entries
      .map(([area, info]) => {
        const clamped = Math.max(10, Math.min(98, Math.round(info.score)));
        const pillStyle =
          clamped >= 75
            ? "background:#dcfce7;color:#15803d;"
            : clamped >= 50
              ? "background:#fef3c7;color:#b45309;"
              : "background:#fee2e2;color:#b91c1c;";
        return `
          <div class="area-tile">
            <div class="area-tile-top">
              <h4>${escapeHtml(area)}</h4>
              <span class="area-score-pill" style="${pillStyle}">${clamped}/100</span>
            </div>
            <p>${info.safe} safe location${info.safe === 1 ? "" : "s"} · ${info.risk} caution/risk report${info.risk === 1 ? "" : "s"}</p>
          </div>
        `;
      })
      .join("");
  }

  /** Render searchable & filterable recently updated reports feed */
  function renderRecentReports() {
    const listEl = $("recent-reports-list");
    if (!listEl) return;

    const query = ($("reports-search")?.value || "").trim().toLowerCase();
    const filter = $("reports-status-filter")?.value || "all";

    const filtered = state.reports.filter((r) => {
      const meta = window.SheSafeMap.CATEGORY_META[r.category] || { severity: "caution" };
      if (filter === "safe" && meta.severity !== "safe") return false;
      if (filter === "caution" && meta.severity !== "caution") return false;
      if (filter === "risk" && meta.severity !== "risk") return false;
      if (filter === "pending_review" && r.status !== "pending_review") return false;
      if (filter === "sample" && !r.isSample) return false;
      if (query) {
        const hay = `${r.locationName} ${r.category} ${r.area} ${r.description}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<p class="muted-text">No reports match your current filter.</p>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((r) => {
        const meta = window.SheSafeMap.CATEGORY_META[r.category] || { severity: "caution" };
        const statusChip = r.isSample
          ? `<span class="status-chip status-sample">Fictional Sample</span>`
          : r.status === "verified"
            ? `<span class="status-chip status-verified">Verified</span>`
            : `<span class="status-chip status-pending">Pending Review</span>`;

        const publicDesc = r.sensitive && !r.isSample
          ? "Sensitive report: detailed text hidden publicly until reviewed by moderators."
          : r.description;

        const modButtons = state.moderatorMode
          ? `
            ${r.status !== "verified" ? `<button type="button" class="btn btn-sm btn-soft" data-mod-action="verify" data-id="${escapeHtml(r.id)}">Approve</button>` : ""}
            <button type="button" class="btn btn-sm btn-outline" data-mod-action="remove" data-id="${escapeHtml(r.id)}">Remove</button>
          `
          : "";

        return `
          <article class="report-item sev-${meta.severity}">
            <div class="report-item-body">
              <div class="report-item-top">
                <strong>${escapeHtml(r.locationName)}</strong>
                <span class="popup-tag ${meta.severity}">${escapeHtml(r.category)}</span>
                ${statusChip}
              </div>
              <p>${escapeHtml(publicDesc)}</p>
              <div class="report-item-meta">${escapeHtml(r.area || "Campus Corridor")} · Updated ${formatDate(r.createdAt)}</div>
            </div>
            <div class="report-item-actions">
              <button type="button" class="btn btn-sm btn-outline" data-focus-report="${escapeHtml(r.id)}">View on Map</button>
              ${modButtons}
            </div>
          </article>
        `;
      })
      .join("");
  }

  /** Refresh KPIs, charts, area grid, and recent report list */
  function renderDashboard() {
    let safeCount = 0;
    let cautionCount = 0;
    let riskCount = 0;
    let pendingCount = 0;

    for (const r of state.reports) {
      const meta = window.SheSafeMap.CATEGORY_META[r.category];
      if (!meta) continue;
      if (meta.severity === "safe") safeCount += 1;
      else if (meta.severity === "caution") cautionCount += 1;
      else riskCount += 1;
      if (r.status === "pending_review") pendingCount += 1;
    }

    const total = state.reports.length;
    const riskTotal = cautionCount + riskCount;

    $("hero-total-reports").textContent = total;
    $("hero-safe-count").textContent = safeCount;
    $("hero-risk-count").textContent = riskTotal;

    $("dash-total-reports").textContent = total;
    $("dash-safe-reports").textContent = safeCount;
    $("dash-risk-reports").textContent = riskTotal;
    $("dash-pending-reports").textContent = pendingCount;

    const sampleCount = state.reports.filter((r) => r.isSample).length;
    $("dash-sample-note").textContent = sampleCount
      ? `Includes ${sampleCount} fictional sample record${sampleCount === 1 ? "" : "s"}`
      : "All live community reports";

    renderDonutChart(safeCount, cautionCount, riskCount);
    renderCategoryBarChart();
    renderAreaSummary();
    renderRecentReports();
  }

  /** Reload all reports from Firebase/localStorage and update map + route + dashboard */
  async function refreshAllData() {
    state.reports = await window.SheSafeFirebase.fetchReports();
    window.SheSafeMap.renderMarkers(state.reports, state.mapFilter);
    renderDashboard();
    const startVal = $("start-location")?.value || "College";
    const endVal = $("end-location")?.value || "PG / Hostel";
    updateRouteComparison(startVal, endVal);
  }

  /** Bind UI event listeners */
  function bindEvents() {
    // Mobile nav toggle
    const mobileBtn = $("mobile-menu-btn");
    const mainNav = $("main-nav");
    mobileBtn?.addEventListener("click", () => {
      const isOpen = mainNav.classList.toggle("open");
      mobileBtn.setAttribute("aria-expanded", String(isOpen));
    });
    mainNav?.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        mainNav.classList.remove("open");
        mobileBtn?.setAttribute("aria-expanded", "false");
        mainNav.querySelectorAll("a").forEach((l) => l.classList.remove("active"));
        a.classList.add("active");
      });
    });

    // Route search form
    $("route-search-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const start = $("start-location").value.trim();
      const end = $("end-location").value.trim();
      if (!start || !end) {
        showToast("Please enter both starting location and destination.", "warning");
        return;
      }
      updateRouteComparison(start, end, { scrollToMap: true });
      showToast("Updated Fastest vs. Safest route comparison.", "success");
    });

    $("swap-locations-btn")?.addEventListener("click", () => {
      const s = $("start-location");
      const e = $("end-location");
      const tmp = s.value;
      s.value = e.value;
      e.value = tmp;
    });

    $("load-demo-btn")?.addEventListener("click", () => {
      $("start-location").value = "College";
      $("end-location").value = "PG / Hostel";
      updateRouteComparison("College", "PG / Hostel", { scrollToMap: true });
      showToast("Loaded fictional demo route: College → PG / Hostel.", "success");
    });

    // Map marker filters
    document.querySelectorAll("[data-map-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-map-filter]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mapFilter = btn.dataset.mapFilter;
        window.SheSafeMap.renderMarkers(state.reports, state.mapFilter);
      });
    });

    // Pick-on-map mode toggle
    $("pick-on-map-btn")?.addEventListener("click", (ev) => {
      state.pickMode = !state.pickMode;
      window.SheSafeMap.setPickMode(state.pickMode);
      ev.currentTarget.setAttribute("aria-pressed", String(state.pickMode));
      ev.currentTarget.textContent = state.pickMode ? "Click Anywhere on Map..." : "+ Click Map to Report";
      if (state.pickMode) {
        showToast("Click any point on the map to fill coordinates in the Report form.", "info");
      }
    });

    $("reset-map-view-btn")?.addEventListener("click", () => {
      window.SheSafeMap.fitActiveRoutes();
    });

    // Report form helpers
    $("report-description")?.addEventListener("input", (ev) => {
      $("desc-char-counter").textContent = `${ev.target.value.length} / 400`;
    });

    $("pick-location-jump-btn")?.addEventListener("click", () => {
      state.pickMode = true;
      window.SheSafeMap.setPickMode(true);
      const toggleBtn = $("pick-on-map-btn");
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-pressed", "true");
        toggleBtn.textContent = "Click Anywhere on Map...";
      }
      $("map-section")?.scrollIntoView({ behavior: "smooth" });
      showToast("Click a point on the map to auto-fill Latitude & Longitude.", "info");
    });

    $("use-map-center-btn")?.addEventListener("click", () => {
      const c = window.SheSafeMap.getCenter();
      $("report-lat").value = c.lat.toFixed(5);
      $("report-lng").value = c.lng.toFixed(5);
      window.SheSafeMap.setPickedLocation(c.lat, c.lng, true);
      showToast("Filled current map center coordinates.", "success");
    });

    $("use-gps-btn")?.addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("Geolocation is not supported in this browser.", "warning");
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          $("report-lat").value = latitude.toFixed(5);
          $("report-lng").value = longitude.toFixed(5);
          window.SheSafeMap.setPickedLocation(latitude, longitude, true);
          window.SheSafeMap.focusReport({ lat: latitude, lng: longitude });
          showToast("Current location filled into the report form.", "success");
        },
        () => showToast("Location permission denied. You can click the map instead.", "warning")
      );
    });

    // Optional Gemini Draft Triage
    $("ai-triage-btn")?.addEventListener("click", async () => {
      const locationName = $("report-location-name").value.trim();
      const category = $("report-category").value;
      const description = $("report-description").value.trim();
      const outBox = $("ai-triage-result");

      if (!description && !locationName) {
        showToast("Type a location name and description first.", "warning");
        return;
      }

      outBox.classList.remove("hidden");
      outBox.textContent = "Checking draft for privacy & category fit...";
      try {
        const res = await window.SheSafeGemini.triageReportDraft({ locationName, category, description });
        outBox.textContent = res.text;
        if (!category && res.suggestedCategory) {
          $("report-category").value = res.suggestedCategory;
        }
        showToast(res.source === "gemini" ? "Gemini draft review complete." : "Local privacy check complete.", "success");
      } catch (err) {
        outBox.textContent = `Could not reach Gemini API: ${err.message}\nFalling back to local check...`;
        showToast("Gemini call failed — check API settings.", "warning");
      }
    });

    // Submit community report
    $("report-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const errBox = $("report-form-error");
      errBox.classList.add("hidden");

      // Light anti-spam cooldown (4 seconds)
      if (Date.now() - state.lastSubmitAt < 4000) {
        errBox.textContent = "Please wait a few seconds before submitting another report.";
        errBox.classList.remove("hidden");
        return;
      }

      const submitBtn = $("submit-report-btn");
      submitBtn.disabled = true;
      submitBtn.textContent = "Submitting...";

      try {
        const created = await window.SheSafeFirebase.submitReport({
          locationName: $("report-location-name").value,
          category: $("report-category").value,
          description: $("report-description").value,
          lat: $("report-lat").value,
          lng: $("report-lng").value,
          sensitive: $("report-sensitive").checked
        });

        state.lastSubmitAt = Date.now();
        ev.target.reset();
        $("desc-char-counter").textContent = "0 / 400";
        $("ai-triage-result")?.classList.add("hidden");

        await refreshAllData();
        window.SheSafeMap.focusReport(created);
        showToast(
          `Report saved (${created.storage === "firestore" ? "Firestore" : "Local Demo"}) with status Pending Review.`,
          "success"
        );
      } catch (err) {
        errBox.textContent = err.message || "Could not submit report. Please check all fields.";
        errBox.classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Submit Community Report";
      }
    });

    // Optional Gemini Route Safety Briefing
    $("generate-briefing-btn")?.addEventListener("click", async () => {
      if (!state.currentComparison) return;
      const out = $("ai-briefing-output");
      const btn = $("generate-briefing-btn");
      out.classList.remove("hidden");
      out.textContent = "Preparing safety briefing...";
      btn.disabled = true;

      try {
        const result = await window.SheSafeGemini.generateRouteBriefing(state.currentComparison);
        out.textContent = result.text;
        showToast(
          result.source === "gemini" ? "Gemini safety briefing generated." : "Local preview briefing ready.",
          "success"
        );
      } catch (err) {
        out.textContent = `Gemini API error: ${err.message}\nTip: Clear your key in Settings to use Local Preview mode.`;
        showToast("Gemini briefing failed. Check Settings.", "error");
      } finally {
        btn.disabled = false;
      }
    });

    // Dashboard search, filter & demo moderator toggle
    $("reports-search")?.addEventListener("input", renderRecentReports);
    $("reports-status-filter")?.addEventListener("change", renderRecentReports);
    $("demo-moderator-toggle")?.addEventListener("change", (ev) => {
      state.moderatorMode = ev.target.checked;
      renderRecentReports();
      showToast(
        state.moderatorMode
          ? "Demo Moderator Mode ON — you can approve or remove pending reports."
          : "Demo Moderator Mode OFF.",
        "info"
      );
    });

    // Delegated actions inside Recent Reports list
    $("recent-reports-list")?.addEventListener("click", async (ev) => {
      const focusBtn = ev.target.closest("[data-focus-report]");
      if (focusBtn) {
        const found = state.reports.find((r) => r.id === focusBtn.dataset.focusReport);
        if (found) {
          $("map-section")?.scrollIntoView({ behavior: "smooth" });
          window.SheSafeMap.focusReport(found);
        }
        return;
      }

      const modBtn = ev.target.closest("[data-mod-action]");
      if (modBtn) {
        const id = modBtn.dataset.id;
        const action = modBtn.dataset.modAction;
        try {
          await window.SheSafeFirebase.updateReportStatus(id, action === "verify" ? "verified" : "removed");
          await refreshAllData();
          showToast(action === "verify" ? "Report approved and score recalculated." : "Report removed.", "success");
        } catch (err) {
          showToast(err.message || "Moderation update failed.", "error");
        }
      }
    });

    // Modals close buttons & backdrop clicks
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (ev) => {
        if (ev.target === bd) bd.classList.add("hidden");
      });
    });

    // Auth modal controls
    $("auth-btn")?.addEventListener("click", () => openModal("auth-modal"));
    document.querySelectorAll(".auth-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".auth-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        state.authMode = tab.dataset.authMode;
        $("auth-submit-btn").textContent = state.authMode === "signup" ? "Create Account" : "Sign In";
      });
    });

    $("auth-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const errEl = $("auth-error");
      errEl.classList.add("hidden");
      try {
        const email = $("auth-email").value.trim();
        const pass = $("auth-password").value;
        if (state.authMode === "signup") {
          await window.SheSafeFirebase.signUp(email, pass);
        } else {
          await window.SheSafeFirebase.signIn(email, pass);
        }
        ev.target.reset();
        closeModal("auth-modal");
        showToast("Signed in successfully.", "success");
      } catch (err) {
        errEl.textContent = err.message || "Authentication failed.";
        errEl.classList.remove("hidden");
      }
    });

    $("auth-signout-btn")?.addEventListener("click", async () => {
      await window.SheSafeFirebase.signOut();
      closeModal("auth-modal");
      showToast("Signed out.", "info");
    });

    // AI Settings modal controls
    const openAiModal = () => {
      const cfg = window.SheSafeGemini.getConfig();
      $("gemini-proxy-url").value = cfg.proxyUrl;
      $("gemini-api-key").value = cfg.apiKey;
      openModal("ai-modal");
    };
    $("open-ai-settings-btn")?.addEventListener("click", openAiModal);
    $("configure-ai-inline-btn")?.addEventListener("click", openAiModal);

    $("ai-settings-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      window.SheSafeGemini.saveConfig({
        proxyUrl: $("gemini-proxy-url").value,
        apiKey: $("gemini-api-key").value
      });
      updateStatusBadges();
      closeModal("ai-modal");
      showToast(`AI mode updated: ${window.SheSafeGemini.getModeLabel()}.`, "success");
    });

    $("clear-ai-settings-btn")?.addEventListener("click", () => {
      window.SheSafeGemini.clearConfig();
      $("gemini-proxy-url").value = "";
      $("gemini-api-key").value = "";
      updateStatusBadges();
      closeModal("ai-modal");
      showToast("Switched to offline Local Preview mode.", "info");
    });
  }

  /** Sync auth button and modal view with current Firebase/Demo user */
  function setupAuthListener() {
    window.SheSafeFirebase.onAuthChange((user) => {
      const btn = $("auth-btn");
      const outView = $("auth-signed-out-view");
      const inView = $("auth-signed-in-view");
      if (user) {
        btn.textContent = user.email.split("@")[0];
        outView.classList.add("hidden");
        inView.classList.remove("hidden");
        $("auth-user-email").textContent = user.email;
        $("auth-user-mode").textContent = user.isDemo
          ? "Local Demo session (configure Firebase for real auth)."
          : "Authenticated via Firebase Authentication.";
      } else {
        btn.textContent = "Sign In";
        outView.classList.remove("hidden");
        inView.classList.add("hidden");
      }
    });
  }

  /** Boot sequence */
  async function initApp() {
    bindEvents();
    setupAuthListener();

    // Initialize Leaflet interactive map
    window.SheSafeMap.initMap({
      onPickLocation: (lat, lng, wasPickMode) => {
        $("report-lat").value = lat.toFixed(5);
        $("report-lng").value = lng.toFixed(5);
        if (wasPickMode) {
          state.pickMode = false;
          window.SheSafeMap.setPickMode(false);
          const toggleBtn = $("pick-on-map-btn");
          if (toggleBtn) {
            toggleBtn.setAttribute("aria-pressed", "false");
            toggleBtn.textContent = "+ Click Map to Report";
          }
          showToast("Location selected! Complete the form below to submit.", "success");
        }
      }
    });

    // Initialize Firebase (gracefully falls back to Local Demo Mode)
    await window.SheSafeFirebase.init();
    updateStatusBadges();

    // Load reports, draw markers, run College -> PG / Hostel demo comparison
    await refreshAllData();
  }

  document.addEventListener("DOMContentLoaded", initApp);
})();
