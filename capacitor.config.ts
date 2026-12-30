import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.folioscan.app',
  appName: 'FolioScan',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#fdfdfd',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
