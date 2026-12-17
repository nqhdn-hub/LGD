import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { getOneSignalAppId, initOneSignalIfConfigured } from './utils/oneSignal';

if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    const oneSignalAppId = getOneSignalAppId();
    if (oneSignalAppId) {
      void initOneSignalIfConfigured().then((ok) => {
        if (!ok) {
          navigator.serviceWorker.register('/OneSignalSDKWorker.js').catch(() => {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
          });
        }
      });
    } else {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
