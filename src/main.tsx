import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { isNativeApp, setupNativeApp } from './lib/native'

setupNativeApp()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Service worker: offline shell + system notifications (needed on phones to show notifications).
// (Not in the installed Android app: its files are already on the phone.)
if ('serviceWorker' in navigator && !isNativeApp()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('Service worker was not registered:', error);
    });
  });
}
