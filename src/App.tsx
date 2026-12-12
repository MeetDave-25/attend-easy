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
import { useUiStore } from "./store/uiStore";
import { toast } from "sonner";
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
    const setSync = useUiStore.getState().setSyncStatus;
    // Offline demo accounts have no server session — everything stays in this browser.
    if (currentUserId.startsWith("local-")) { setSync("demo", "Demo mode — changes stay on this device"); return; }

    const role = useTimetableStore.getState().currentUser?.role;
    const myFacultyId = () => useTimetableStore.getState().currentUser?.facultyId;
    let disposed = false;
    let version: number | undefined;      // server version this device last loaded/saved
    let pending = false;                   // local changes not yet on the server
    let loading = false;
    let saving = false;
    let loadedOnce = false;
    let applyingRemote = false;
    let errorToastShown = false;
    let saveTimer: number | undefined;
    let retryTimer: number | undefined;

    const unionById = <T extends { id: string }>(a: T[], b: T[]) => {
      const map = new Map<string, T>();
      for (const item of [...b, ...a]) map.set(item.id, item);
      return [...map.values()];
    };

    const hasLocalData = () => {
      const st = useTimetableStore.getState();
      return st.faculty.length > 0 || st.subjects.length > 0 || st.classrooms.length > 0 || st.semesters.length > 0 || st.timetableEntries.length > 0;
    };

    type Remote = Awaited<ReturnType<typeof syncAPI.getState>>;
    /** Put server data into the store. keepLocal = this device has unsaved changes to merge. */
    const applyRemote = (remote: Remote) => {
      const local = useTimetableStore.getState();
      const remoteNotifications = Array.isArray(remote.notifications) ? remote.notifications : [];
      const remoteLeave = Array.isArray(remote.leaveEntries) ? remote.leaveEntries : [];
      const { collegeConfig, version: _v, ...shared } = remote;
      let data: Parameters<typeof local.hydrateSharedData>[0];
      if (role === "hod" && pending) {
        // HOD's own edits win; only add what others created meanwhile (teacher leave, notifications).
        data = { leaveEntries: unionById(local.leaveEntries, remoteLeave), notifications: unionById(local.notifications, remoteNotifications) };
      } else if (role === "faculty" && pending) {
        const me = myFacultyId();
        data = {
          ...shared, ...(collegeConfig ? { collegeConfig } : {}),
          leaveEntries: [...remoteLeave.filter(l => l.facultyId !== me), ...local.leaveEntries.filter(l => l.facultyId === me)],
          notifications: unionById(local.notifications, remoteNotifications),
        };
      } else {
        data = { ...shared, notifications: remoteNotifications, leaveEntries: remoteLeave, ...(collegeConfig ? { collegeConfig } : {}) };
      }
      applyingRemote = true;
      // Marked remote so new notifications from others pop up live (toast + vibration + system tray).
      void runRemoteUpdate(() => useTimetableStore.getState().hydrateSharedData(data));
      applyingRemote = false;
    };

    const scheduleSave = (delay = 700) => {
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => { void save(); }, delay);
    };

    const load = async () => {
      if (disposed || loading || saving) return;
      loading = true;
      if (!loadedOnce) setSync("loading", "Loading college data…");
      try {
        const remote = await syncAPI.getState();
        if (disposed) return;
        version = remote.version ?? 0;
        const remoteEmpty = !remote.collegeConfig?.isConfigured && !remote.faculty.length && !remote.subjects.length
          && !remote.semesters.length && !remote.timetableEntries.length;
        if (role === "hod" && remoteEmpty && hasLocalData()) {
          // First upload: the server is empty and this HOD device already has the college data.
          pending = true;
        } else {
          applyRemote(remote);
        }
        loadedOnce = true;
        if (!pending) setSync("saved", "Up to date");
      } catch (error) {
        setSync("error", "Can't reach the server — retrying…");
        if (retryTimer) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => { void load(); }, 10_000);
        console.warn("[Sync] load failed:", error instanceof Error ? error.message : error);
      } finally {
        loading = false;
        if (!disposed && loadedOnce && pending) scheduleSave(0);
      }
    };

    const save = async () => {
      if (disposed || !loadedOnce || loading || saving || !pending) return;
      if (role !== "hod" && role !== "faculty") { pending = false; return; }
      saving = true;
      pending = false;
      setSync("saving", "Saving…");
      try {
        const st = useTimetableStore.getState();
        if (role === "hod") {
          const result = await syncAPI.saveState({
            faculty: st.faculty, subjects: st.subjects, classrooms: st.classrooms, semesters: st.semesters,
            timeSlots: st.timeSlots, timetableEntries: st.timetableEntries, notifications: st.notifications,
            collegeConfig: st.collegeConfig, leaveEntries: st.leaveEntries, substitutions: st.substitutions,
            requests: st.requests, baseVersion: version,
          });
          if (result && typeof result.version === "number") version = result.version;
        } else {
          const me = myFacultyId();
          const result = await syncAPI.savePersonal({
            leaveEntries: st.leaveEntries.filter(l => l.facultyId === me),
            notifications: st.notifications,
          });
          if (result && typeof result.version === "number") version = result.version;
        }
        errorToastShown = false;
        setSync("saved", "Saved — everyone can see it");
      } catch (error) {
        pending = true;
        const status = (error as { status?: number })?.status;
        const message = error instanceof Error ? error.message : "Save failed";
        if (status === 409) {
          // Someone saved a newer version: load it, merge our edits, then save again.
          saving = false;
          setSync("saving", "Merging with changes from another device…");
          await load();
          return;
        }
        if (status === 403 || status === 400) {
          pending = false;
          setSync("error", message);
          if (!errorToastShown) { toast.error("Not saved to the server", { description: message }); errorToastShown = true; }
          return;
        }
        setSync("error", "Not saved — retrying…");
        if (!errorToastShown) {
          toast.error("Your changes are not on the server yet", { description: `${message}. The app keeps trying automatically.` });
          errorToastShown = true;
        }
        if (retryTimer) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => { void save(); }, 15_000);
      } finally {
        saving = false;
      }
    };

    const unsubscribe = useTimetableStore.subscribe((state, prev) => {
      if (applyingRemote || role === "student") return;
      const changed = role === "hod"
        ? (state.collegeConfig !== prev.collegeConfig || state.faculty !== prev.faculty || state.subjects !== prev.subjects ||
          state.classrooms !== prev.classrooms || state.semesters !== prev.semesters || state.timeSlots !== prev.timeSlots ||
          state.timetableEntries !== prev.timetableEntries || state.notifications !== prev.notifications ||
          state.leaveEntries !== prev.leaveEntries || state.substitutions !== prev.substitutions || state.requests !== prev.requests)
        : (state.leaveEntries !== prev.leaveEntries || state.notifications !== prev.notifications);
      if (!changed) return;
      pending = true;
      if (loadedOnce) { setSync("saving", "Saving…"); scheduleSave(); }
    });

    void load();
    const refreshOnFocus = () => { void load(); };
    window.addEventListener("focus", refreshOnFocus);
    // Others see changes within ~15 seconds.
    const refreshTimer = window.setInterval(() => { if (!pending) void load(); }, 15_000);

    return () => {
      disposed = true;
      if (saveTimer) window.clearTimeout(saveTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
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
