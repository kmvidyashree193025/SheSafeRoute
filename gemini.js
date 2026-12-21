/**
 * SheSafe Route – Optional Gemini API Companion Module
 * ----------------------------------------------------
 * IMPORTANT: Core route comparison, safety scoring, map markers, reporting,
 * and dashboard DO NOT require AI or any paid API.
 *
 * This module adds two OPTIONAL enhancements powered by Gemini (gemini-4-hydrogen):
 *   1. Smart Route Safety Briefing — turns exact community report data into a
 *      calm, practical walking checklist comparing Fastest vs. Safest routes.
 *   2. Draft Report Triage — checks new report descriptions for accidental PII
 *      (phone numbers, emails, room numbers, plates) and suggests a category.
 *
 * Security best practice:
 *   - For deployment, point `proxyUrl` to a lightweight backend endpoint
 *     (example included in README.md using @google/genai SDK) so your API key
 *     stays on the server.
 *   - For quick local college demos, an API key entered in the Settings modal
 *     is stored strictly in sessionStorage (cleared when the browser tab closes).
 *   - When neither is configured, deterministic local preview helpers run so
 *     every button stays functional offline.
 */

(function () {
  "use strict";

  const SESSION_KEY_NAME = "shesafe_gemini_temp_key";
  const SESSION_PROXY_NAME = "shesafe_gemini_proxy_url";
  const DEFAULT_MODEL = "gemini-4-hydrogen";

  function getConfig() {
    return {
      apiKey: sessionStorage.getItem(SESSION_KEY_NAME) || "",
      proxyUrl: sessionStorage.getItem(SESSION_PROXY_NAME) || "",
      model: DEFAULT_MODEL
    };
  }

  function saveConfig({ apiKey, proxyUrl }) {
    if (proxyUrl && proxyUrl.trim()) {
      sessionStorage.setItem(SESSION_PROXY_NAME, proxyUrl.trim());
    } else {
      sessionStorage.removeItem(SESSION_PROXY_NAME);
    }
    if (apiKey && apiKey.trim()) {
      sessionStorage.setItem(SESSION_KEY_NAME, apiKey.trim());
    } else if (apiKey === "") {
      sessionStorage.removeItem(SESSION_KEY_NAME);
    }
  }

  function clearConfig() {
    sessionStorage.removeItem(SESSION_KEY_NAME);
    sessionStorage.removeItem(SESSION_PROXY_NAME);
  }

  function getModeLabel() {
    const cfg = getConfig();
    if (cfg.proxyUrl) return "Live Gemini (Proxy)";
    if (cfg.apiKey) return "Live Gemini (Local Key)";
    return "Local Preview";
  }

  function isLiveConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.proxyUrl || cfg.apiKey);
  }

  /**
   * Call Gemini via either the configured backend proxy (recommended) or
   * direct REST Interactions API for local demo testing.
   */
  async function callGemini(promptText) {
    const cfg = getConfig();

    if (cfg.proxyUrl) {
      const res = await fetch(cfg.proxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: cfg.model, prompt: promptText })
      });
      if (!res.ok) {
        throw new Error(`Proxy error (${res.status}). Check your backend server.`);
      }
      const data = await res.json();
      if (!data.text) {
        throw new Error("Proxy response did not contain a text field.");
      }
      return data.text;
    }

    if (cfg.apiKey) {
      const res = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.apiKey
        },
        body: JSON.stringify({
          model: cfg.model,
          input: promptText,
          store: false
        })
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`Gemini API returned ${res.status}. ${errBody.slice(0, 120)}`);
      }
      const data = await res.json();
      if (data.output_text) return data.output_text;

      // Fallback extraction from steps array if REST payload omits output_text
      if (Array.isArray(data.steps)) {
        const texts = [];
        for (const step of data.steps) {
          if (step.type === "model_output" && Array.isArray(step.content)) {
            for (const part of step.content) {
              if (part.type === "text" && part.text) texts.push(part.text);
            }
          }
        }
        if (texts.length) return texts.join("\n").trim();
      }
      throw new Error("Received an unexpected Gemini API response shape.");
    }

    throw new Error("NO_GEMINI_CONFIG");
  }

  /** Deterministic local briefing when Gemini API is not configured. */
  function buildLocalBriefing(comparison) {
    const { startLabel, endLabel, fastest, safest } = comparison;
    const extraMin = Math.max(0, safest.durationMin - fastest.durationMin);
    const fastIssues = fastest.factors.filter((f) => f.delta < 0);
    const safePos = safest.factors.filter((f) => f.delta > 0);
    const safeIssues = safest.factors.filter((f) => f.delta < 0);

    const lines = [
      `Route Summary (${startLabel} → ${endLabel}):`,
      `• Choosing "${safest.name}" scores ${safest.score}/100 compared to ${fastest.score}/100 on "${fastest.name}" (+${extraMin} min extra walk).`
    ];

    if (fastIssues.length) {
      lines.push(
        `• Caution on Fastest Route: Passes ${fastIssues.map((i) => i.title).join(", ")}.`
      );
    }
    if (safePos.length) {
      lines.push(
        `• Helpful Anchors on Safest Route: Near ${safePos.map((i) => i.title).join(", ")}.`
      );
    }
    if (safeIssues.length) {
      lines.push(
        `• Still watch out for: ${safeIssues.map((i) => i.title).join(", ")} near the suggested path.`
      );
    } else {
      lines.push(
        "• Practical Tips: Keep your phone charged, share live ETA with a trusted contact if walking late, and stay on well-lit main sidewalks."
      );
    }
    lines.push(
      "• Reminder: Scores come from community/sample reports only and never guarantee safety."
    );
    return { text: lines.join("\n"), source: "local" };
  }

  /** Generate a calm, grounded Route Safety Briefing. */
  async function generateRouteBriefing(comparison) {
    if (!isLiveConfigured()) {
      return buildLocalBriefing(comparison);
    }

    const prompt = [
      "You are a concise, calm women's safety navigation assistant for the app SheSafe Route.",
      "Summarize the comparison between the Fastest Route and Safest Suggested Route using ONLY the structured community report facts below.",
      "Rules:",
      "- Never claim any route is guaranteed safe.",
      "- Use 4 to 5 short bullet points.",
      "- Mention the exact minutes tradeoff and key positive/negative landmarks.",
      "- Keep tone practical, reassuring, and non-alarmist.",
      "",
      `Journey: ${comparison.startLabel} to ${comparison.endLabel}`,
      `Fastest Route: ${comparison.fastest.name}, ${comparison.fastest.distanceKm.toFixed(2)} km, ${comparison.fastest.durationMin} min, score ${comparison.fastest.score}/100.`,
      `Fastest nearby reports: ${comparison.fastest.factors.map((f) => `${f.category}: ${f.title} (${f.delta > 0 ? "+" : ""}${f.delta})`).join("; ") || "None"}`,
      `Safest Route: ${comparison.safest.name}, ${comparison.safest.distanceKm.toFixed(2)} km, ${comparison.safest.durationMin} min, score ${comparison.safest.score}/100.`,
      `Safest nearby reports: ${comparison.safest.factors.map((f) => `${f.category}: ${f.title} (${f.delta > 0 ? "+" : ""}${f.delta})`).join("; ") || "None"}`
    ].join("\n");

    const text = await callGemini(prompt);
    return { text, source: "gemini" };
  }

  /** Local deterministic PII + category check fallback. */
  function buildLocalTriage({ locationName, category, description }) {
    const combined = `${locationName} ${description}`.toLowerCase();
    const warnings = [];

    if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(description)) {
      warnings.push("Contains an email address (will be redacted automatically).");
    }
    if (/(?:\+?\d[\d\s\-()]{7,14}\d)/.test(description)) {
      warnings.push("Contains a phone number (will be redacted automatically).");
    }
    if (/\b(room|flat|apt|apartment)\s*#?\s*\d+/i.test(description)) {
      warnings.push("Mentions a room/flat number — consider removing it for privacy.");
    }
    if (/\b[A-Z]{2}\s?\d{2}\s?[A-Z]{1,2}\s?\d{4}\b/i.test(description)) {
      warnings.push("Looks like a vehicle license plate — do not publish plates publicly.");
    }

    let suggested = category || "Poor Street Lighting";
    if (/lamp|light|dark|dim|bulb|flicker/.test(combined)) {
      suggested = /working|bright|led|well-lit|fixed/.test(combined)
        ? "Working Streetlight"
        : "Poor Street Lighting";
    } else if (/harass|catcall|follow|stare|eve[- ]?teas|unsafe man|grop/.test(combined)) {
      suggested = "Harassment Report";
    } else if (/empty|deserted|isolated|alone|no people|lonely/.test(combined)) {
      suggested = "Isolated Area";
    } else if (/footpath|pavement|sidewalk|pothole|drain|slab|broken/.test(combined)) {
      suggested = "Broken Footpath";
    } else if (/pharmacy|shop|store|cafe|medical|24x7|24\/7|guard/.test(combined)) {
      suggested = "Safe Shop";
    } else if (/crowd|busy|market|junction|commuter|footfall/.test(combined)) {
      suggested = "Crowded Public Area";
    }

    const lines = [
      `Local Privacy & Triage Check (connect Gemini for live AI review):`,
      `• Privacy: ${warnings.length ? warnings.join(" ") : "No obvious phone, email, room, or plate details detected."}`,
      `• Suggested Category: ${suggested}${category && category !== suggested ? ` (currently "${category}")` : " (matches your selection)"}`,
      `• Clarity: ${description.trim().length < 28 ? "Add time of day or nearby landmark to help moderators verify faster." : "Good level of objective detail for moderator review."}`
    ];
    return { text: lines.join("\n"), suggestedCategory: suggested, source: "local" };
  }

  /** Optional Gemini check for draft community safety reports. */
  async function triageReportDraft({ locationName, category, description }) {
    if (!isLiveConfigured()) {
      return buildLocalTriage({ locationName, category, description });
    }

    const prompt = [
      "You are moderating a draft community safety report for SheSafe Route.",
      "Review the draft for: (1) accidental personal identifying information (names, phone numbers, emails, flat/room numbers, vehicle plates), (2) which of the 7 allowed categories fits best, and (3) one short tip to make the report more objective and verifiable.",
      "Allowed categories: Poor Street Lighting, Harassment Report, Isolated Area, Broken Footpath, Safe Shop, Working Streetlight, Crowded Public Area.",
      "Respond in 3 concise bullet points labeled Privacy, Suggested Category, and Moderation Tip.",
      "",
      `Location: ${locationName}`,
      `Selected Category: ${category || "None"}`,
      `Description: ${description}`
    ].join("\n");

    const text = await callGemini(prompt);
    const localHint = buildLocalTriage({ locationName, category, description });
    return { text, suggestedCategory: localHint.suggestedCategory, source: "gemini" };
  }

  window.SheSafeGemini = {
    getConfig,
    saveConfig,
    clearConfig,
    getModeLabel,
    isLiveConfigured,
    generateRouteBriefing,
    triageReportDraft
  };
})();
