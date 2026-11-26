import { getApp, getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";

const useEmulators = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_NEXNOTE_EMULATORS === "true";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = useEmulators || Object.values(firebaseConfig).every(Boolean);

const existingApp = getApps().length ? getApp() : null;
const app = isFirebaseConfigured
  ? existingApp ?? initializeApp(useEmulators ? { apiKey: "demo-nexnote", projectId: "demo-nexnote" } : firebaseConfig)
  : null;

export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;

if (useEmulators && !existingApp && typeof window !== "undefined" && auth && db) {
  connectAuthEmulator(auth, "http://127.0.0.1:9433");
  connectFirestoreEmulator(db, "127.0.0.1", 9434);
}
