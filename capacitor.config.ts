import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ezan.lavender',
  appName: 'Lavender',
  webDir: 'dist',
  backgroundColor: '#121019',
  server: { androidScheme: 'https', cleartext: true },
  plugins: {
    SystemBars: { insetsHandling: 'css', style: 'DARK', initialViewportFitValueHint: 'cover' },
    LocalNotifications: { smallIcon: 'ic_stat_lavender', iconColor: '#b9a2ff' },
  },
};

export default config;
