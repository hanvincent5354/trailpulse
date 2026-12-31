import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.trailpulse.offline',
  appName: 'TrailPulse Offline',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    Geolocation: {
      // Native background location permissions configured in AndroidManifest.xml / Info.plist
    },
  },
};

export default config;
