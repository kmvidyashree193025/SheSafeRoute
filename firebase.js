/**
 * SheSafe Route – Firebase Firestore & Authentication Layer
 * ----------------------------------------------------------
 * 1. Replace FIREBASE_CONFIG placeholders below with your own Firebase Web App
 *    credentials to enable live Cloud Firestore and Firebase Authentication.
 * 2. When placeholders are left untouched, the app automatically switches to
 *    Local Demo Mode (localStorage + clearly labeled fictional sample reports)
 *    so every feature still works immediately for demonstrations.
 */

(function () {
  "use strict";

  const FIREBASE_CONFIG = {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT_ID.appspot.com",
    messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
    appId: "YOUR_APP_ID"
  };

  const LOCAL_REPORTS_KEY = "shesafe_reports_v1";
  const LOCAL_USER_KEY = "shesafe_demo_user_v1";
  const COLLECTION_NAME = "safety_reports";

  /**
   * Fictional sample dataset for the College -> PG / Hostel demo scenario.
   * Coordinates sit around a pleasant demo campus area (Bengaluru Indiranagar
   * neighborhood tiles used only for map background — all incidents/places
   * are strictly FICTIONAL sample records).
   */
  const SAMPLE_REPORTS = [
    {
      id: "sample-1",
      locationName: "Back Lane Shortcut (Near Old Wall)",
      area: "Back Lane Zone",
      category: "Poor Street Lighting",
      description:
        "[Fictional Sample Data] Two streetlamps remain non-functional after 7:30 PM along the shortcut behind the college wall, making visibility low.",
      lat: 12.9746,
      lng: 77.6034,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-18T19:30:00Z"
    },
    {
      id: "sample-2",
      locationName: "Quiet Warehouse Stretch",
      area: "Back Lane Zone",
      category: "Isolated Area",
      description:
        "[Fictional Sample Data] Very few pedestrians and closed shutter shops along this 250 m link after sunset.",
      lat: 12.9756,
      lng: 77.6064,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-17T20:15:00Z"
    },
    {
      id: "sample-3",
      locationName: "Old Shortcut Corner",
      area: "Back Lane Zone",
      category: "Harassment Report",
      description:
        "[Fictional Sample Data] Moderated summary: community report of repeated catcalling near the unlit turn during evening hours. Avoid travelling alone if possible.",
      lat: 12.9750,
      lng: 77.6049,
      status: "verified",
      isSample: true,
      sensitive: true,
      createdAt: "2026-12-16T21:00:00Z"
    },
    {
      id: "sample-4",
      locationName: "East Drainage Sidewalk",
      area: "Library Road",
      category: "Broken Footpath",
      description:
        "[Fictional Sample Data] Uneven paving slabs near the bus alcove make walking slower at night.",
      lat: 12.9736,
      lng: 77.6018,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-15T18:45:00Z"
    },
    {
      id: "sample-5",
      locationName: "CarePlus 24x7 Pharmacy & Safe Shop",
      area: "Market Square",
      category: "Safe Shop",
      description:
        "[Fictional Sample Data] Well-lit 24-hour pharmacy with staffed entrance, visible street frontage, and seating where commuters can pause safely.",
      lat: 12.9708,
      lng: 77.6054,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-19T09:10:00Z"
    },
    {
      id: "sample-6",
      locationName: "Main Avenue LED Streetlight Corridor",
      area: "Main Avenue",
      category: "Working Streetlight",
      description:
        "[Fictional Sample Data] Bright overhead LED streetlamps run continuously along this avenue with clear sightlines to the hostel turn.",
      lat: 12.9722,
      lng: 77.6085,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-20T10:00:00Z"
    },
    {
      id: "sample-7",
      locationName: "Market Square Junction",
      area: "Market Square",
      category: "Crowded Public Area",
      description:
        "[Fictional Sample Data] Active bus stop, tea stalls, and regular commuter footfall until 10:30 PM.",
      lat: 12.9711,
      lng: 77.6071,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-20T18:20:00Z"
    },
    {
      id: "sample-8",
      locationName: "Metro Plaza North Exit",
      area: "Metro Plaza",
      category: "Working Streetlight",
      description:
        "[Fictional Sample Data] Security kiosk, CCTV signage, and floodlights illuminate the exit ramp and auto stand.",
      lat: 12.9739,
      lng: 77.6114,
      status: "verified",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-19T21:10:00Z"
    },
    {
      id: "sample-9",
      locationName: "Park Rear Walkway",
      area: "Tech Park Lane",
      category: "Poor Street Lighting",
      description:
        "[Fictional Sample Data] Overgrown tree canopy blocks streetlight coverage along the park boundary wall.",
      lat: 12.9776,
      lng: 77.6088,
      status: "pending_review",
      isSample: true,
      sensitive: false,
      createdAt: "2026-12-21T07:45:00Z"
    }
  ];

  // Runtime state
  let firebaseEnabled = false;
  let db = null;
  let auth = null;
  let fsOps = null;
  let authOps = null;
  let currentUser = null;
  const authListeners = new Set();

  /** Check whether user replaced placeholder Firebase config strings. */
  function isConfigured() {
    return (
      FIREBASE_CONFIG.apiKey &&
      !FIREBASE_CONFIG.apiKey.startsWith("YOUR_") &&
      FIREBASE_CONFIG.projectId &&
      !FIREBASE_CONFIG.projectId.startsWith("YOUR_")
    );
  }

  /**
   * Automatically mask accidental personal identifying information (PII)
   * such as phone numbers and email addresses before storing any report.
   */
  function sanitizePII(text) {
    if (!text) return "";
    return String(text)
      // Email addresses
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email redacted]")
      // Phone numbers (8 to 13 digits with optional spaces/dashes/+91)
      .replace(/(?:\+?\d[\d\s\-()]{7,14}\d)/g, "[phone redacted]")
      // Basic HTML tag stripping to prevent XSS
      .replace(/[<>]/g, "")
      .trim();
  }

  /** Infer a readable neighborhood area name from coordinates. */
  function inferArea(lat, lng) {
    if (lat >= 12.9742 && lng < 77.6075) return "Back Lane Zone";
    if (lat < 12.9720 && lng <= 77.6078) return "Market Square";
    if (lat < 12.9745 && lng > 77.6075) return "Main Avenue";
    if (lat >= 12.9745 && lng >= 77.6075) return "Tech Park Lane";
    return "Campus Corridor";
  }

  /** Read user-submitted local demo reports from localStorage. */
  function readLocalUserReports() {
    try {
      const raw = localStorage.getItem(LOCAL_REPORTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  /** Persist user-submitted local demo reports to localStorage. */
  function writeLocalUserReports(list) {
    try {
      localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(list));
    } catch (_err) {
      // Ignore storage quota errors gracefully
    }
  }

  /** Notify subscribed UI listeners of auth state changes. */
  function emitAuth(user) {
    currentUser = user;
    authListeners.forEach((cb) => {
      try {
        cb(user);
      } catch (_err) {
        // Ignore callback failure
      }
    });
  }

  /**
   * Initialize Firebase v10 modular SDK dynamically if configured.
   * Falls back cleanly to Local Demo Mode otherwise or if offline.
   */
  async function init() {
    if (!isConfigured()) {
      const saved = localStorage.getItem(LOCAL_USER_KEY);
      if (saved) {
        try {
          emitAuth(JSON.parse(saved));
        } catch (_e) {
          emitAuth(null);
        }
      }
      return getStatus();
    }

    try {
      const [appMod, fsMod, authMod] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js")
      ]);

      const app = appMod.initializeApp(FIREBASE_CONFIG);
      db = fsMod.getFirestore(app);
      auth = authMod.getAuth(app);
      fsOps = fsMod;
      authOps = authMod;
      firebaseEnabled = true;

      authMod.onAuthStateChanged(auth, (fbUser) => {
        if (fbUser) {
          emitAuth({ uid: fbUser.uid, email: fbUser.email, isDemo: false });
        } else {
          emitAuth(null);
        }
      });
    } catch (err) {
      console.warn("Firebase could not load; using Local Demo Mode instead.", err);
      firebaseEnabled = false;
    }
    return getStatus();
  }

  /** Fetch merged reports (Firestore live docs or localStorage + sample data). */
  async function fetchReports() {
    const localSubmitted = readLocalUserReports();

    if (firebaseEnabled && db && fsOps) {
      try {
        const q = fsOps.query(
          fsOps.collection(db, COLLECTION_NAME),
          fsOps.orderBy("createdAt", "desc")
        );
        const snap = await fsOps.getDocs(q);
        const remoteReports = snap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
          isSample: Boolean(doc.data().isSample)
        }));
        return [...remoteReports, ...SAMPLE_REPORTS].sort(
          (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
        );
      } catch (err) {
        console.warn("Firestore read failed; showing sample/local reports.", err);
      }
    }

    // Merge user local reports + sample fictional data
    const sampleOverrides = JSON.parse(localStorage.getItem("shesafe_sample_status_v1") || "{}");
    const samples = SAMPLE_REPORTS.map((r) =>
      sampleOverrides[r.id] ? { ...r, status: sampleOverrides[r.id] } : r
    ).filter((r) => r.status !== "removed");

    return [...localSubmitted, ...samples].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );
  }

  /**
   * Validate, sanitize, and save a new community report.
   * New reports ALWAYS start with status "pending_review" so unverified
   * claims are never immediately treated as confirmed facts.
   */
  async function submitReport(payload) {
    const cleanName = sanitizePII(payload.locationName).slice(0, 80);
    const cleanDesc = sanitizePII(payload.description).slice(0, 400);
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);

    if (!cleanName || cleanName.length < 3) {
      throw new Error("Please enter a valid location name (at least 3 characters).");
    }
    if (!payload.category) {
      throw new Error("Please select a report category.");
    }
    if (!cleanDesc || cleanDesc.length < 12) {
      throw new Error("Please describe the area condition in at least 12 characters.");
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new Error("Please choose a valid map location.");
    }

    const reportObj = {
      locationName: cleanName,
      area: inferArea(lat, lng),
      category: payload.category,
      description: cleanDesc,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      sensitive: Boolean(payload.sensitive || payload.category === "Harassment Report"),
      status: "pending_review", // Always moderated before becoming verified
      isSample: false,
      createdAt: new Date().toISOString(),
      // Do NOT store email or personal identifying info in public documents
      hasAccount: Boolean(currentUser)
    };

    if (firebaseEnabled && db && fsOps) {
      const docRef = await fsOps.addDoc(fsOps.collection(db, COLLECTION_NAME), reportObj);
      return { id: docRef.id, ...reportObj, storage: "firestore" };
    }

    const created = {
      id: "local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      ...reportObj
    };
    const existing = readLocalUserReports();
    existing.unshift(created);
    writeLocalUserReports(existing);
    return { ...created, storage: "local" };
  }

  /** Update a report status (used by Demo Moderator Mode preview). */
  async function updateReportStatus(id, newStatus) {
    if (firebaseEnabled && db && fsOps && !id.startsWith("sample-")) {
      const ref = fsOps.doc(db, COLLECTION_NAME, id);
      if (newStatus === "removed") {
        await fsOps.deleteDoc(ref);
      } else {
        await fsOps.updateDoc(ref, { status: newStatus });
      }
      return true;
    }

    if (id.startsWith("sample-")) {
      const overrides = JSON.parse(localStorage.getItem("shesafe_sample_status_v1") || "{}");
      overrides[id] = newStatus;
      localStorage.setItem("shesafe_sample_status_v1", JSON.stringify(overrides));
      return true;
    }

    const list = readLocalUserReports();
    const updated =
      newStatus === "removed"
        ? list.filter((item) => item.id !== id)
        : list.map((item) => (item.id === id ? { ...item, status: newStatus } : item));
    writeLocalUserReports(updated);
    return true;
  }

  /** Optional Authentication: Sign In */
  async function signIn(email, password) {
    if (!email || !password || password.length < 6) {
      throw new Error("Enter a valid email and password (minimum 6 characters).");
    }
    if (firebaseEnabled && auth && authOps) {
      const cred = await authOps.signInWithEmailAndPassword(auth, email.trim(), password);
      return { uid: cred.user.uid, email: cred.user.email, isDemo: false };
    }
    const demoUser = { uid: "demo-" + Date.now(), email: email.trim(), isDemo: true };
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(demoUser));
    emitAuth(demoUser);
    return demoUser;
  }

  /** Optional Authentication: Create Account */
  async function signUp(email, password) {
    if (!email || !password || password.length < 6) {
      throw new Error("Enter a valid email and password (minimum 6 characters).");
    }
    if (firebaseEnabled && auth && authOps) {
      const cred = await authOps.createUserWithEmailAndPassword(auth, email.trim(), password);
      return { uid: cred.user.uid, email: cred.user.email, isDemo: false };
    }
    const demoUser = { uid: "demo-" + Date.now(), email: email.trim(), isDemo: true };
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(demoUser));
    emitAuth(demoUser);
    return demoUser;
  }

  /** Optional Authentication: Sign Out */
  async function signOut() {
    if (firebaseEnabled && auth && authOps) {
      await authOps.signOut(auth);
      return;
    }
    localStorage.removeItem(LOCAL_USER_KEY);
    emitAuth(null);
  }

  function onAuthChange(cb) {
    authListeners.add(cb);
    cb(currentUser);
    return () => authListeners.delete(cb);
  }

  function getStatus() {
    return {
      configured: isConfigured(),
      connected: firebaseEnabled,
      mode: firebaseEnabled ? "firebase" : "local",
      label: firebaseEnabled ? "Firebase Firestore Live" : "Demo Storage (Local)"
    };
  }

  window.SheSafeFirebase = {
    init,
    isConfigured,
    getStatus,
    fetchReports,
    submitReport,
    updateReportStatus,
    sanitizePII,
    signIn,
    signUp,
    signOut,
    onAuthChange,
    SAMPLE_REPORTS
  };
})();
