import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { readFileSync } from "fs";

const config = JSON.parse(readFileSync("firebase-applet-config.json", "utf8"));
const app = initializeApp({ projectId: config.projectId });

export const adminAuth = getAuth(app);
export const adminDb = getFirestore(app, config.firestoreDatabaseId);
