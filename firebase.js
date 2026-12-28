/**
 * firebase.js
 * Handles Firebase Firestore & Authentication integration, validation,
 * PII protection, moderation defaults, and automatic localStorage fallback
 * when Firebase credentials are not yet configured.
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore,
  collection,
  addDoc,
  onSnapshot,
  doc,
  updateDoc,
  query,
  orderBy,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

/**
 * Replace these placeholder values with your Firebase project's web config
 * (see README.md for step-by-step instructions).
 */
export const firebaseConfig = {
  apiKey: 'YOUR_FIREBASE_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.appspot.com',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_APP_ID'
};

/**
 * Metadata for the 7 supported safety report categories.
 */
export const CATEGORY_META = {
  'Poor Street Lighting': {
    group: 'caution',
    markerColor: 'yellow',
    shortCode: 'L',
    weight: -10,
    nightWeight: -16,
    label: 'Poor Street Lighting'
  },
  'Harassment Report': {
    group: 'risk',
    markerColor: 'red',
    shortCode: '!',
    weight: -24,
    nightWeight: -28,
    label: 'Harassment Report'
  },
  'Isolated Area': {
    group: 'risk',
    markerColor: 'red',
    shortCode: 'I',
    weight: -16,
    nightWeight: -22,
    label: 'Isolated Area'
  },
  'Broken Footpath': {
    group: 'risk',
    markerColor: 'red',
    shortCode: 'B',
    weight: -11,
    nightWeight: -14,
    label: 'Broken Footpath'
  },
  'Safe Shop': {
    group: 'safe',
    markerColor: 'green',
    shortCode: 'S',
    weight: 12,
    nightWeight: 15,
    label: 'Safe Shop'
  },
  'Working Streetlight': {
    group: 'safe',
    markerColor: 'green',
    shortCode: 'W',
    weight: 9,
    nightWeight: 14,
    label: 'Working Streetlight'
  },
  'Crowded Public Area': {
    group: 'safe',
    markerColor: 'green',
    shortCode: 'C',
    weight: 11,
    nightWeight: 13,
    label: 'Crowded Public Area'
  }
};

export const ALLOWED_CATEGORIES = Object.keys(CATEGORY_META);

const LOCAL_STORAGE_KEY = 'shesafe_route_reports_v2';
const REPORTS_COLLECTION = 'safety_reports';

let db = null;
let auth = null;
let isFirebaseConfigured = false;
let currentUser = null;
const localReportListeners = new Set();
const authListeners = new Set();
let lastSubmitTimestamp = 0;

/**
 * Checks whether the user has replaced placeholder Firebase config values.
 */
function hasValidFirebaseConfig(cfg) {
  return (
    cfg &&
    typeof cfg.apiKey === 'string' &&
    cfg.apiKey.trim() !== '' &&
    !cfg.apiKey.includes('YOUR_FIREBASE') &&
    !cfg.projectId.includes('YOUR_PROJECT')
  );
}

/**
 * Initializes Firebase Firestore & Auth if configured; otherwise activates
 * localStorage-backed demonstration mode so all app features still work.
 */
export function initFirebaseService() {
  if (hasValidFirebaseConfig(firebaseConfig)) {
    try {
      const app = initializeApp(firebaseConfig);
      db = getFirestore(app);
      auth = getAuth(app);
      isFirebaseConfigured = true;

      onAuthStateChanged(auth, (user) => {
        currentUser = user
          ? { uid: user.uid, email: user.email || 'Firebase User', isDemo: false }
          : null;
        authListeners.forEach((cb) => cb(currentUser));
      });

      return { mode: 'firebase', label: 'Firebase Cloud Connected' };
    } catch (err) {
      console.warn('Firebase initialization failed, falling back to local mode:', err);
    }
  }

  isFirebaseConfigured = false;
  ensureLocalStore();
  return { mode: 'local', label: 'Local Storage Mode (Configure firebase.js for Cloud)' };
}

/**
 * Ensures localStorage is initialized cleanly without hardcoded demo coordinates.
 */
function ensureLocalStore() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify([]));
      return;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify([]));
    }
  } catch (err) {
    console.warn('Could not access localStorage:', err);
  }
}

function getLocalReports() {
  ensureLocalStore();
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalReports(reports) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports));
  } catch (err) {
    console.warn('Unable to persist reports to localStorage:', err);
  }
  localReportListeners.forEach((cb) => cb([...reports]));
}

/**
 * Strips HTML tags to prevent XSS and trims text.
 */
export function sanitizeText(value) {
  return String(value || '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detects personal identifying information (phone numbers, emails, social handles)
 * so sensitive reports do not publish PII.
 */
export function containsPersonalInfo(text) {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}/i;
  const phoneRegex = /(?:\+?\d[\d\s\-()]{6,}\d)/;
  const handleRegex = /(?:^|\s)@[a-zA-Z0-9_]{3,}/;
  return emailRegex.test(text) || phoneRegex.test(text) || handleRegex.test(text);
}

/**
 * Validates and normalizes a community report submission before saving.
 */
export function validateAndPrepareReport(input) {
  const locationName = sanitizeText(input.locationName);
  const areaName = sanitizeText(input.areaName);
  const category = sanitizeText(input.category);
  const description = sanitizeText(input.description);
  const lat = Number(input.lat);
  const lng = Number(input.lng);

  // Basic rate-limiting against accidental double-clicks or spam
  const now = Date.now();
  if (now - lastSubmitTimestamp < 3500) {
    return { valid: false, error: 'Please wait a few seconds before submitting another report.' };
  }

  if (locationName.length < 3) {
    return { valid: false, error: 'Please enter a location name (at least 3 characters).' };
  }
  if (areaName.length < 2) {
    return { valid: false, error: 'Please enter a neighborhood or area name.' };
  }
  if (!ALLOWED_CATEGORIES.includes(category)) {
    return { valid: false, error: 'Please select a valid safety report category.' };
  }
  if (description.length < 12) {
    return { valid: false, error: 'Please provide a helpful description (at least 12 characters).' };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { valid: false, error: 'Please pick a valid map location or enter valid coordinates.' };
  }
  if (containsPersonalInfo(locationName) || containsPersonalInfo(description)) {
    return {
      valid: false,
      error: 'Privacy Guard: Please remove phone numbers, email addresses, or @handles before submitting.'
    };
  }

  // Sensitive harassment reports store a privacy-protected public summary
  const isSensitive = category === 'Harassment Report';
  const publicDescription = isSensitive
    ? `Community caution logged (unverified, privacy-protected): ${description}`
    : description;

  return {
    valid: true,
    payload: {
      locationName,
      areaName,
      category,
      description: publicDescription,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      isSample: false,
      isVerified: false,
      status: 'unverified',
      reporterType: currentUser ? 'signed-in-member' : 'anonymous-community',
      createdAt: new Date().toISOString()
    }
  };
}

/**
 * Subscribes to live safety reports (Firestore onSnapshot or local store).
 */
export function subscribeToReports(callback) {
  if (isFirebaseConfigured && db) {
    try {
      const q = query(collection(db, REPORTS_COLLECTION), orderBy('createdAt', 'desc'));
      return onSnapshot(
        q,
        async (snapshot) => {
          const docs = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...data,
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.createdAt || new Date().toISOString())
            };
          });

          callback(docs);
        },
        (error) => {
          console.warn('Firestore snapshot error, using local fallback:', error);
          callback(getLocalReports());
        }
      );
    } catch (err) {
      console.warn('Failed to attach Firestore listener:', err);
    }
  }

  localReportListeners.add(callback);
  callback(getLocalReports());
  return () => localReportListeners.delete(callback);
}

/**
 * Saves a validated safety report to Firestore (or localStorage fallback).
 */
export async function saveSafetyReport(rawInput) {
  const check = validateAndPrepareReport(rawInput);
  if (!check.valid) {
    throw new Error(check.error);
  }

  lastSubmitTimestamp = Date.now();
  const record = check.payload;

  if (isFirebaseConfigured && db) {
    try {
      const docRef = await addDoc(collection(db, REPORTS_COLLECTION), {
        ...record,
        createdAt: serverTimestamp(),
        // Store optional uid privately on backend doc, never render in public UI
        submittedByUid: currentUser ? currentUser.uid : null
      });
      return { id: docRef.id, ...record, storage: 'firebase' };
    } catch (err) {
      console.warn('Firestore write failed, saving locally:', err);
    }
  }

  const existing = getLocalReports();
  const localRecord = {
    id: `community-${Date.now()}`,
    ...record
  };
  saveLocalReports([localRecord, ...existing]);
  return { ...localRecord, storage: 'local' };
}

/**
 * Toggles moderation verification status on a community report (for review/demo).
 */
export async function toggleReportVerification(reportId, nextVerified) {
  const nextStatus = nextVerified ? 'verified' : 'unverified';

  if (isFirebaseConfigured && db && !String(reportId).startsWith('sample-') && !String(reportId).startsWith('community-')) {
    try {
      await updateDoc(doc(db, REPORTS_COLLECTION, reportId), {
        isVerified: nextVerified,
        status: nextStatus
      });
      return;
    } catch (err) {
      console.warn('Firestore moderation update failed, updating local view:', err);
    }
  }

  const updated = getLocalReports().map((r) =>
    r.id === reportId ? { ...r, isVerified: nextVerified, status: nextStatus } : r
  );
  saveLocalReports(updated);
}

/* ==========================================================================
   Optional Firebase Authentication Helpers
   ========================================================================== */

export function subscribeToAuth(callback) {
  authListeners.add(callback);
  callback(currentUser);
  return () => authListeners.delete(callback);
}

export async function signInWithEmail(email, password) {
  if (!email || !password || password.length < 6) {
    throw new Error('Enter a valid email and a password of at least 6 characters.');
  }

  if (isFirebaseConfigured && auth) {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return cred.user;
  }

  // Local demo fallback when Firebase keys are not configured
  currentUser = { uid: 'demo-user', email, isDemo: true };
  authListeners.forEach((cb) => cb(currentUser));
  return currentUser;
}

export async function signUpWithEmail(email, password) {
  if (!email || !password || password.length < 6) {
    throw new Error('Enter a valid email and a password of at least 6 characters.');
  }

  if (isFirebaseConfigured && auth) {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    return cred.user;
  }

  currentUser = { uid: 'demo-user', email, isDemo: true };
  authListeners.forEach((cb) => cb(currentUser));
  return currentUser;
}

export async function signInWithGoogle() {
  if (isFirebaseConfigured && auth) {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  }
  throw new Error('Google Sign-In requires Firebase credentials in firebase.js. Use Email Sign-In for local demo mode.');
}

export async function signOutUser() {
  if (isFirebaseConfigured && auth) {
    await signOut(auth);
  }
  currentUser = null;
  authListeners.forEach((cb) => cb(null));
}

export function getFirebaseModeInfo() {
  return {
    isFirebaseConfigured,
    currentUser
  };
}
