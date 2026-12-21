# SheSafe Route – Not Just SOS

> **Your Journey. Your Safety. Your Choice.**

A responsive women's safety-based navigation web application that compares the **Fastest Route (Red)** with a **Safest Suggested Route (Green)** using community-reported lighting, safe shops, crowded areas, isolated stretches, broken footpaths, and harassment alerts.

---

## Features Built

1. **Modern Responsive Homepage**
   - Dark purple, white, and soft pink palette with green (safe) and red (warning) indicators
   - Route search form (`Starting Location`, `Destination`, Swap button, `Find Safe Routes`)
   - Interactive route preview card + "Why Not Just SOS?" comparison section
2. **Interactive Leaflet.js + OpenStreetMap Map**
   - Color-coded SVG markers:
     - **Green:** Safe Shop, Working Streetlight, Crowded Public Area
     - **Yellow:** Poor Street Lighting, Broken Footpath
     - **Red:** Harassment Report, Isolated Area
   - Click any marker to view details (with privacy redaction for sensitive reports)
   - Click anywhere on the map to pick coordinates for a new report
   - Graceful offline fallback notice if OpenStreetMap tiles fail to load
3. **Graph-Based Route Comparison & Transparent Safety Scoring**
   - Uses real Dijkstra shortest-path vs. safety-weighted path algorithms in `map.js`
   - Compares distance, estimated walking time, alert/anchor counts, and score out of 100 (clamped to `10–98` because **no route is guaranteed safe**)
   - Lists every contributing report and its exact point impact
   - Demo scenario ready out of the box: **College → PG / Hostel** using clearly labeled fictional sample data
4. **Report an Area with Validation & Moderation**
   - Supports all 7 categories, character counter, coordinates picker, GPS option, and sensitive-report privacy flag
   - Masks phone numbers and emails automatically before saving (`sanitizePII`)
   - New submissions start as **`pending_review`** so unverified reports are never shown as confirmed facts
5. **Safety Dashboard**
   - Live KPIs (Total, Safe, Risk & Caution, Pending Verification)
   - Responsive SVG Donut Chart & Category Bar Chart
   - Area Safety Index breakdown + searchable/filterable Recently Updated Reports
   - Optional **Demo Moderator Mode** toggle to approve/remove reports and watch the route score recalculate live
6. **Optional Gemini API Companion (`gemini.js`)**
   - **Core routing requires zero AI and zero paid APIs.**
   - Adds two optional features powered by `gemini-4-hydrogen`:
     - **Smart Route Safety Briefing** — plain-language night-travel summary of the exact route reports
     - **Draft Report Privacy & Category Triage** — checks draft reports for accidental PII (names, phones, emails, room numbers, plates) and suggests the best category
   - Falls back cleanly to a deterministic **Local Preview** when no API key or proxy is configured.

---

## Project Structure

```text
shesafe-route/
├── index.html     # Semantic HTML5 layout, forms, modals & charts
├── style.css      # Responsive CSS3 design system (mobile, tablet, desktop)
├── firebase.js    # Firebase Firestore & Auth integration + LocalStorage fallback
├── gemini.js      # Optional Gemini API companion + local rule-based fallback
├── map.js         # Leaflet map, markers, Dijkstra routing & safety scoring
├── script.js      # Main UI controller, dashboard charts & moderation flow
└── README.md      # Setup instructions (this file)
```

---

## How to Run Locally

1. Open the folder in VS Code and start **Live Server**, **OR** run a quick local static server:
   ```bash
   python -m http.server 8000
   ```
2. Open `http://localhost:8000` in your browser.
3. The app immediately works in **Demo Storage (Local)** mode with fictional sample data for **College → PG / Hostel**.

---

## Firebase Firestore & Authentication Setup (Optional for Live Cloud Storage)

1. Go to the [Firebase Console](https://console.firebase.google.com/) and create a free-tier project.
2. Add a **Web App** (`</>`) and copy the `firebaseConfig` object.
3. Open `firebase.js` and replace the placeholder strings in `FIREBASE_CONFIG`.
4. Enable **Cloud Firestore** (test or production mode) and **Authentication → Email/Password**.
5. Recommended basic Firestore Security Rules:
   ```javascript
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /safety_reports/{docId} {
         // Public read for approved/non-sensitive summaries (filter in UI)
         allow read: if true;
         // Anyone may submit ONLY a pending_review report with required fields
         allow create: if request.resource.data.status == 'pending_review'
                       && request.resource.data.locationName is string
                       && request.resource.data.description is string
                       && request.resource.data.category is string;
         // Only authenticated moderators should update or delete in production
         allow update, delete: if request.auth != null;
       }
     }
   }
   ```

---

## Optional Gemini API Setup

SheSafe Route works completely without AI. To enable live Gemini responses (`gemini-4-hydrogen`):

### Option A: Recommended Secure Backend Proxy (Production / Deployment)
Never expose a Gemini API key in frontend JavaScript for a deployed site. Create a tiny Node.js proxy:

```bash
npm init -y
npm install express cors @google/genai
```

Save as `server.js`:
```javascript
import express from "express";
import cors from "cors";
import { GoogleGenAI } from "@google/genai";

const app = express();
app.use(cors());
app.use(express.json());

// Reads GEMINI_API_KEY from environment variable automatically
const client = new GoogleGenAI({});

app.post("/api/gemini", async (req, res) => {
  try {
    const { model = "gemini-4-hydrogen", prompt } = req.body || {};
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Missing prompt" });
    }
    const interaction = await client.interactions.create({
      model,
      input: prompt,
      store: false
    });
    res.json({ text: interaction.output_text || "" });
  } catch (err) {
    res.status(500).json({ error: err.message || "Gemini request failed" });
  }
});

app.listen(3001, () => console.log("Gemini proxy running on http://localhost:3001"));
```

Run with your environment variable set, then click **AI Companion** in the SheSafe Route navbar and enter `http://localhost:3001/api/gemini`.

### Option B: Quick Local Demo Only
For local college demos, click **AI Companion** in the navbar and paste your free-tier key. It is saved **only in `sessionStorage`** and automatically erased when the browser tab closes.

---

## Safety Scoring Formula

Every route starts at **70 / 100** (neutral baseline). Community reports within **180 meters** adjust the score (clamped to `10–98`):

| Category | Verified Impact | Pending Impact |
|---|---|---|
| Safe Shop | `+9` | `+3` |
| Working Streetlight | `+8` | `+3` |
| Crowded Public Area | `+10` | `+4` |
| Poor Street Lighting | `−14` | `−5` |
| Broken Footpath | `−9` | `−3` |
| Isolated Area | `−18` | `−6` |
| Harassment Report | `−24` | `−8` |

---

## Disclaimer & Ethics

- **No route is guaranteed safe.** Safety scores are informational estimates derived from available community reports and clearly labeled fictional sample records.
- Do not publish personal identifying information in reports.
- In an emergency, always contact local emergency services directly (e.g., India: **112** Emergency, **1091** / **181** Women Helpline).
