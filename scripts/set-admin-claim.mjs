import { loadEnvConfig } from "@next/env";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

loadEnvConfig(process.cwd());

const userIdentifier = process.argv[2]?.trim();
const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n");

if (!userIdentifier) {
  throw new Error("Usage: node scripts/set-admin-claim.mjs <Firebase user ID or email>");
}
if (!projectId || !clientEmail || !privateKey) {
  throw new Error("Set the Firebase Admin service account values in .env.local first.");
}

const app = initializeApp(
  { credential: cert({ projectId, clientEmail, privateKey }) },
  "notely-admin-claim",
);
const auth = getAuth(app);
const user = userIdentifier.includes("@")
  ? await auth.getUserByEmail(userIdentifier)
  : await auth.getUser(userIdentifier);

await auth.setCustomUserClaims(user.uid, { ...user.customClaims, admin: true });
console.log(`Granted the administrator claim to Firebase user ${user.uid}.`);
console.log("The user must refresh their ID token (for example, sign out and back in) for it to take effect.");
await app.delete();
