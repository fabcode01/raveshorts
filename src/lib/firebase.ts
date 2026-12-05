import { initializeApp, getApps, getApp } from "firebase/app";
import { getDatabase, Database } from "firebase/database";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyDqOsgGmthJAVMLjJ62amtl8Fq54CdjDIA",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "raveshorts-3cea3.firebaseapp.com",
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || "https://raveshorts-3cea3-default-rtdb.firebaseio.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "raveshorts-3cea3",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "raveshorts-3cea3.firebasestorage.app",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "334292997029",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:334292997029:web:f67c2f73bd7859cfb6ce4c",
};

let dbInstance: Database | null = null;

export function getRealtimeDb(): Database {
  if (!dbInstance) {
    const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    dbInstance = getDatabase(app, firebaseConfig.databaseURL);
  }
  return dbInstance;
}
