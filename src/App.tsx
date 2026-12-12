import { useState, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import AppShell from "./components/layout/AppShell";
import Login from "./pages/Login";
import Landing from "./pages/Landing";
import StudentPortal from "./pages/StudentPortal";
import ModernSplashScreen from "./components/shared/ModernSplashScreen";
import ErrorBoundary from "./components/shared/ErrorBoundary";
import { useTimetableStore } from "./store/timetableStore";
import { syncAPI } from "./lib/api";
import { LiveNotifications, runRemoteUpdate } from "./lib/liveNotifications";


const queryClient = new QueryClient();
const SPLASH_SESSION_KEY = "attendeasy_splash_seen";

// Auth Guard
const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { currentUser } = useTimetableStore();
  if (!currentUser) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

const SplashGate = ({ showSplash, onComplete }: { showSplash: boolean; onComplete: () => void }) => {
  if (!showSplash) return null;
  return <ModernSplashScreen onComplete={onComplete} />;
};

const App = () => {
  // Show once per browser tab/session. Logout and internal navigation do not
  // restart it, but a fresh app session gets the full launch experience.
  const [showSplash, setShowSplash] = useState(() => {
    try {
      return sessionStorage.getItem(SPLASH_SESSION_KEY) !== "true";
    } catch {
      return true;
    }
  });

  const currentUserId = useTimetableStore(state => state.currentUser?.id);

  useEffect(() => {
    if (!currentUserId) return;
    // Offline/local accounts have no server session — keep everything in this browser.
    if (currentUserId.startsWith("local-")) return;

    let isDisposed = false;
    let isHydrated = false;
    let saveTimer: number | undefined;
    let loadInProgress = false;
    let syncErrorShown = false;
    let localRevision = 0;
    let lastSyncedRevision = 0;
    let applyingRemoteState = false;

    const reportSyncError = (message: string, error: unknown) => {
      // Silently log — the app works from localStorage when the server is unreachable.
      // We intentionally do NOT show a toast here because:
      //   1. The timetable system works fully offline using Zustand + localStorage
      //   2. Free hosting backends (Render, Railway) go to sleep and take time to wake
      //   3. Showing an error on every load is confusing when the app still works fine
      if (!syncErrorShown) {
        syncErrorShown = true;
        console.warn('[Sync]', message, error instanceof Error ? error.message : error);
      }
    };

    const getPayload = () => {
      const state = useTimetableStore.getState();
      return {
        faculty: state.faculty,
        subjects: state.subjects,
        classrooms: state.classrooms,
        semesters: state.semesters,
        timeSlots: state.timeSlots,
        timetableEntries: state.timetableEntries,
        notifications: state.notifications,
        collegeConfig: state.collegeConfig,
        // Leave, substitutes and requests are shared too, so every device sees absences.
        leaveEntries: state.leaveEntries,
        substitutions: state.substitutions,
        requests: state.requests,
      };
    };

    const hasWorkspaceData = (state: ReturnType<typeof useTimetableStore.getState>) =>
      state.collegeConfig.isConfigured ||
      state.faculty.length > 0 ||
      state.subjects.length > 0 ||
      state.classrooms.length > 0 ||
      state.semesters.length > 0 ||
      state.timeSlots.length > 0 ||
      state.timetableEntries.length > 0 ||
      state.notifications.length > 0;

    const saveToServer = async (revision = localRevision) => {
      if (isDisposed || !isHydrated || loadInProgress) return;
      try {
        await syncAPI.saveState(getPayload());
        lastSyncedRevision = Math.max(lastSyncedRevision, revision);
      } catch (error) {
        reportSyncError("Shared workspace save failed:", error);
      }
    };

    const unsubscribe = useTimetableStore.subscribe((state, previousState) => {
      const changed = state.collegeConfig !== previousState.collegeConfig ||
        state.faculty !== previousState.faculty ||
        state.subjects !== previousState.subjects ||
        state.classrooms !== previousState.classrooms ||
        state.semesters !== previousState.semesters ||
        state.timeSlots !== previousState.timeSlots ||
        state.timetableEntries !== previousState.timetableEntries ||
        state.notifications !== previousState.notifications ||
        state.leaveEntries !== previousState.leaveEntries ||
        state.substitutions !== previousState.substitutions ||
        state.requests !== previousState.requests;
      if (!changed) return;

      if (!applyingRemoteState) localRevision += 1;

      if (!isHydrated) return;
      if (saveTimer) window.clearTimeout(saveTimer);
      if (applyingRemoteState) return;
      saveTimer = window.setTimeout(() => { void saveToServer(); }, 700);
    });

    const loadFromServer = async () => {
      if (isDisposed || loadInProgress) return;
      loadInProgress = true;
      const revisionAtLoadStart = localRevision;
      isHydrated = false;
      try {
        const remote = await syncAPI.getState();
        if (isDisposed) return;
        const remoteNotifications = Array.isArray(remote.notifications) ? remote.notifications : [];

        const localState = useTimetableStore.getState();
        const remoteHasData = Boolean(
          remote.collegeConfig?.isConfigured ||
          remote.faculty.length ||
          remote.subjects.length ||
          remote.classrooms.length ||
          remote.semesters.length ||
          remote.timeSlots.length ||
          remote.timetableEntries.length ||
          remoteNotifications.length
        );

        if (remoteHasData) {
          if (localRevision === revisionAtLoadStart && localRevision === lastSyncedRevision) {
            const { collegeConfig, ...sharedData } = remote;
            applyingRemoteState = true;
            // Marked as remote so new notifications from other users pop up live (toast + vibration + system tray).
            void runRemoteUpdate(() => useTimetableStore.getState().hydrateSharedData({
              ...sharedData,
              notifications: remoteNotifications,
              ...(collegeConfig ? { collegeConfig } : {}),
            }));
            applyingRemoteState = false;
            lastSyncedRevision = localRevision;
          }
        } else if (hasWorkspaceData(localState) && localRevision === revisionAtLoadStart) {
          // The browser may have the first local copy while the server is empty.
          // Mark it pending so it is uploaded after this read finishes.
          localRevision = Math.max(localRevision, 1);
        }
        isHydrated = true;
      } catch (error) {
        applyingRemoteState = false;
        isHydrated = true;
        reportSyncError("Shared workspace load failed:", error);
      } finally {
        loadInProgress = false;
        if (!isDisposed && isHydrated && localRevision > lastSyncedRevision) {
          void saveToServer(localRevision);
        }
      }
    };

    void loadFromServer();
    const refreshOnFocus = () => { void loadFromServer(); };
    window.addEventListener("focus", refreshOnFocus);
    const refreshTimer = window.setInterval(() => { void loadFromServer(); }, 30000);

    return () => {
      isDisposed = true;
      isHydrated = false;
      if (saveTimer) window.clearTimeout(saveTimer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", refreshOnFocus);
      unsubscribe();
    };
  }, [currentUserId]);

  const handleSplashComplete = () => {
    try {
      sessionStorage.setItem(SPLASH_SESSION_KEY, "true");
    } catch {
      // Continue even if storage is disabled by the browser.
    }
    setShowSplash(false);
  };

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <div className="app-container">
          <Toaster />
          <Sonner />
          <LiveNotifications />

          {/* Cinematic Splash Screen — shown on every full page load */}
          <ErrorBoundary>
            <BrowserRouter>
              <SplashGate showSplash={showSplash} onComplete={handleSplashComplete} />
              <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route
                path="/app/*"
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/student"
                element={
                  <ProtectedRoute>
                    <StudentPortal />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </ErrorBoundary>
        </div>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
