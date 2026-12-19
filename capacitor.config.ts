import type { CapacitorConfig } from '@capacitor/cli';
import type {} from '@capacitor-firebase/authentication';

const config: CapacitorConfig = {
  appId: 'com.lgdhung.app',
  appName: 'LGD HUNG',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ['google.com'],
    },
  },
};

export default config;
