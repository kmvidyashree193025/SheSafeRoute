# SheSafe Route – Not Just SOS

**Tagline:** *"Your Journey. Your Safety. Your Choice."*

SheSafe Route is a responsive, community-driven women's safety navigation web application built to help girls and women compare the **Fastest Route** against a **Safest Suggested Route**—especially at night—rather than relying only on reactive SOS panic buttons.

---

## Key Features

1. **Homepage & Route Search**
   - Clean, responsive design in a **Dark Purple, White, Soft Pink, Safe Green, and Warning Red** palette.
   - Search bar with **Starting Location**, **Destination**, GPS current-location button, map coordinate picker, daytime/night weighting toggle, and **"Find Safe Routes"** CTA.
   - Interactive **Map Preview** in the hero alongside the full workspace below.

2. **Interactive Map (Leaflet.js + OpenStreetMap + Browser GPS)**
   - Renders real OpenStreetMap streets, roads, landmarks, and geographical locations with full pan, zoom, and responsive mobile/desktop resizing.
   - Detects the user's current GPS location on permission grant, adds a pulsing **Current Location** marker with accuracy circle, and handles permission denial/unavailable GPS/tile errors gracefully.
   - Color-coded community safety markers:
     - **Red Markers**: Harassment Report, Isolated Area, Broken Footpath
     - **Yellow Markers**: Poor Street Lighting
     - **Green Markers**: Safe Shop, Working Streetlight, Crowded Public Area
   - Click any marker to read the report description, area, timestamp, and verification status (`Unverified Community Report` or `Reviewed Report`).
   - Click anywhere on the map to report safety information or pin start/destination points.

3. **Route Comparison System (Fastest vs Safest)**
   - Resolves real source and destination addresses via OpenStreetMap Nominatim and computes real street routes via OSRM.
   - **Route 1 – Fastest Route (Red)**: Displays distance, travel time, and nearby safety warnings.
   - **Route 2 – Safest Suggested Route (Green)**: Calculates a transparent **Safety Score out of 100** based on proximity (within 210m) to reported safe spots and risk/lighting hazards, with an itemized explanation of why the score was awarded.
   - **Safety Disclaimer**: Clearly informs users that no route is guaranteed safe and scores reflect available community reports rather than real-time guarantees.

4. **Report an Area (Firestore + Privacy & Moderation)**
   - Supports all 7 categories: *Poor Street Lighting, Harassment Report, Isolated Area, Broken Footpath, Safe Shop, Working Streetlight, Crowded Public Area*.
   - **Validation & PII Protection**: Blocks phone numbers, email addresses, and `@handles` before submission, strips HTML tags, and rate-limits rapid submissions.
   - **Moderation Defaults**: New reports start as **Unverified / Pending Review** so unverified submissions are not presented as confirmed facts.

5. **Safety Dashboard**
   - Live KPIs: Total Reports, Safe Locations, Risk Locations, Poor Lighting Alerts.
   - Visual **Category Bar Chart** and **Safe vs Caution vs Risk SVG Donut Chart**.
   - **Safety Information by Area** summary table and **Recently Updated Reports** feed with `"Locate on Map"` and review toggle controls.

6. **Vercel Production Ready**
   - Uses static ES modules (`<script type="module" src="script.js">`) and HTTPS OpenStreetMap/Nominatim/OSRM/Leaflet endpoints with zero build step required—deploy directly to Vercel as a static site.

---

## Project Structure

```text
shesafe-route/
├── index.html   # Semantic HTML5 layout, search, map, report form, dashboard, auth modal
├── style.css    # Responsive CSS3 styling (mobile, tablet, desktop) & custom marker themes
├── script.js    # UI controller, dashboard charts, form handlers, auth modal logic
├── map.js       # Leaflet.js + OpenStreetMap, GPS marker, Nominatim & OSRM routing, safety scoring
├── firebase.js  # Firebase Firestore & Auth integration + validation & local fallback
└── README.md    # Setup and usage instructions
```

---

## Running Locally

Because the application uses native ES Modules (`<script type="module" src="script.js">`), open it through a local HTTP server (not directly via `file://`):

- **Option 1 (Python)**:
  ```bash
  python -m http.server 8080
  ```
  Then open `http://localhost:8080` in your browser.

- **Option 2 (VS Code Live Server)**:
  Right-click `index.html` and choose **Open with Live Server**.

- **Option 3 (Node.js)**:
  ```bash
  npx serve .
  ```

> **Note:** Out of the box, the app runs in **Local Storage Mode (`localStorage`)** so submitting reports and viewing dashboard analytics work immediately without requiring API keys.

---

## Connecting Firebase Firestore & Authentication

To persist community reports and user logins in your own Firebase project:

1. Go to the [Firebase Console](https://console.firebase.google.com/) and create a new project.
2. Add a **Web App** (`</>`) to your project and copy the `firebaseConfig` object.
3. Open `firebase.js` and replace the placeholder `firebaseConfig` values:
   ```js
   export const firebaseConfig = {
     apiKey: "YOUR_ACTUAL_API_KEY",
     authDomain: "your-project.firebaseapp.com",
     projectId: "your-project",
     storageBucket: "your-project.appspot.com",
     messagingSenderId: "1234567890",
     appId: "1:1234567890:web:abcdef"
   };
   ```
4. In Firebase Console → **Firestore Database**, create a database in **Production** or **Test** mode. Example basic rules for `safety_reports`:
   ```text
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /safety_reports/{reportId} {
         allow read: if true;
         allow create: if request.resource.data.locationName is string
                       && request.resource.data.category is string
                       && request.resource.data.description is string
                       && request.resource.data.status == 'unverified';
         allow update: if request.auth != null;
       }
     }
   }
   ```
5. In Firebase Console → **Authentication → Sign-in method**, enable **Email/Password** (and optionally **Google**).

---

## Disclaimer

No route can be guaranteed safe. Safety scores in SheSafe Route are calculated from available community reports and clearly labeled fictional sample data, and may not reflect current real-world lighting, crowd, or safety conditions.
