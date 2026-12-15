import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { useUiStore } from '@/store/uiStore';

/** True inside the installed Android app (not in a browser). */
export const isNativeApp = () => Capacitor.isNativePlatform();

/**
 * Native app behaviour:
 *  • Android Back button: closes the menu, else goes back, else (on a home screen) leaves the app.
 *  • Status bar in the college colour, light icons.
 *  • Marks <html> with .native-app so CSS can drop web-only bits.
 */
export const setupNativeApp = () => {
  if (!isNativeApp()) return;
  document.documentElement.classList.add('native-app');

  void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  void StatusBar.setBackgroundColor({ color: '#301c79' }).catch(() => {});

  void NativeApp.addListener('backButton', ({ canGoBack }) => {
    const ui = useUiStore.getState();
    if (ui.menuOpen) { ui.setMenuOpen(false); return; }
    if (ui.importOpen) { ui.closeImport(); return; }
    // Any open dialog (Radix) closes on Escape.
    if (document.querySelector('[role="dialog"][data-state="open"]')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    const home = ['/', '/login', '/app', '/app/dashboard', '/student'].includes(window.location.pathname) && !window.location.search;
    if (canGoBack && !home) window.history.back();
    else void NativeApp.minimizeApp();
  });

  // Coming back to the app: refresh shared data (the sync listens for window focus).
  void NativeApp.addListener('resume', () => window.dispatchEvent(new Event('focus')));
};
