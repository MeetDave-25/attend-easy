import { useEffect, useState } from 'react';
import { isNativeApp } from './native';

/** Chrome/Edge/Samsung fire this when the site can be installed as an app. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own "Install app" button instead of the mini-bar
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}

export const isStandalone = () =>
  typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );

const ua = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent);
export const isIos = () => /iPhone|iPad|iPod/i.test(ua()) || (/Macintosh/.test(ua()) && typeof document !== 'undefined' && 'ontouchend' in document);
const isIosNonSafari = () => isIos() && /CriOS|FxiOS|EdgiOS/i.test(ua());

export type InstallMode = 'installed' | 'prompt' | 'ios' | 'ios-other-browser' | 'manual' | 'none';

/**
 * Install state for the "Install app" button:
 *  prompt   – one tap installs (Android Chrome, desktop Chrome/Edge)
 *  ios      – iPhone Safari: show "Share → Add to Home Screen"
 *  manual   – browser supports it but hasn't offered yet: show the menu steps
 *  installed / none – hide the button
 */
export const usePwaInstall = () => {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force(n => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  let mode: InstallMode;
  if (isNativeApp()) mode = 'none';
  else if (isStandalone()) mode = 'installed';
  else if (deferred) mode = 'prompt';
  else if (isIos()) mode = isIosNonSafari() ? 'ios-other-browser' : 'ios';
  else mode = 'manual';

  const install = async () => {
    if (!deferred) return false;
    const ev = deferred;
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    if (outcome === 'accepted') deferred = null;
    notify();
    return outcome === 'accepted';
  };
  return { mode, install };
};
