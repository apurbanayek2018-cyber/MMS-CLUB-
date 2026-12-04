// MMS CLUB: public web config only. NEVER put secrets in this file.
export const firebaseConfig = {
  apiKey: "AIzaSyAhuVcqBguB2bQWknjc0ebP03Q5qB04Gxk",
  authDomain: "viral-link-hub-ee462.firebaseapp.com",
  projectId: "viral-link-hub-ee462",
  storageBucket: "viral-link-hub-ee462.firebasestorage.app",
  messagingSenderId: "120236730877",
  appId: "1:120236730877:web:cd4d0bd029d3ff35ba1194"
};

// One constant for every backend call (avoids 404 path mistakes).
export const API = "/api";

// Brand. The logo image says "MMS HUB"; all app text says "MMS CLUB".
export const BRAND = {
  name: "MMS CLUB",
  tagline: "Rewards Hub",
  poweredBy: "APURBA NAYEK",
  logoUrl: "https://kommodo.ai/i/0SO61SmWnqR2d2ouleko",
  colors: {
    primary: "#ff2d8f",
    accent: "#e8123c",
    gold: "#ffc933",
    bg: "#0a0208"
  },
  defaultLang: "en"
};
