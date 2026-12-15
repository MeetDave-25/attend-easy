import type { CapacitorConfig } from '@capacitor/cli';

/** Native Android app (Capacitor) — wraps the same React app; talks to the Render API. */
const config: CapacitorConfig = {
  appId: 'edu.ljcca.timetable',
  appName: 'LJCCA Timetable',
  webDir: 'dist',
  android: {
    // App pages are served from https://localhost inside the app (accepted by the API's CORS rules).
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: { overlaysWebView: false, style: 'DARK', backgroundColor: '#301c79' },
  },
};

export default config;
