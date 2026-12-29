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

/** Start page of the installed app: goes straight to the right screen for whoever is signed in. */
const OpenApp = () => {
  const { currentUser } = useTimetableStore();
  if (!currentUser) return <Navigate to="/login" replace />;
  return <Navigate to={currentUser.role === "student" ? "/student" : "/app/dashboard"} replace />;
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
    // Old offline-demo sessions (no server account) are no longer supported: sign them out so
    // everyone uses a real account and sees the same shared college data.
    if (currentUserId.startsWith("local-")) { useTimetableStore.getState().setCurrentUser(null); return; }

    const role = useTimetableStore.getState().currentUser?.role;
    const myFacultyId = () => useTimetableStore.getState().currentUser?.facultyId;
    let disposed = false;
    let version: number | undefined;      // server version this device last loaded/saved
    let pending = false;                   // local changes not yet on the server
    let loading = false;
    let saving = false;
    let loadedOnce = false;
    // A teacher or student used this browser before: their copy lacks private details (emails…),
    // so the admin must never save it back. The first load replaces it.
    const COPY_KEY = "ljcca_copy_role";
    let otherRolesCopy = ![null, "hod"].includes(localStorage.getItem(COPY_KEY));
    let applyingRemote = false;
    let errorToastShown = false;
    let saveTimer: number | undefined;
    let retryTimer: number | undefined;
    // Teacher outbox: exactly what this teacher added or withdrew since the last successful send.
    const outbox = { newLeave: new Set<string>(), cancelLeave: new Set<string>(), newReq: new Set<string>(), cancelReq: new Set<string>() };
    const trackOwn = <T extends { id: string; facultyId: string }>(next: T[], prev: T[], add: Set<string>, cancel: Set<string>) => {
      const me = myFacultyId();
      const prevIds = new Set(prev.filter(x => x.facultyId === me).map(x => x.id));
      const nextIds = new Set(next.filter(x => x.facultyId === me).map(x => x.id));
      for (const id of nextIds) if (!prevIds.has(id)) { add.add(id); cancel.delete(id); }
      for (const id of prevIds) if (!nextIds.has(id)) { if (add.has(id)) add.delete(id); else cancel.add(id); }
    };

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
      if (role === "hod" && pending && !otherRolesCopy) {
        // HOD's own edits win; only add what others created meanwhile (teacher leave, notifications).
        // (A local "pending" item missing on the server was withdrawn by the teacher — don't bring it back.)
        const remoteReq = Array.isArray(remote.requests) ? remote.requests : [];
        const rl = new Set(remoteLeave.map(l => l.id));
        const rr = new Set(remoteReq.map(r => r.id));
        data = {
          leaveEntries: unionById(local.leaveEntries.filter(l => l.status !== "pending" || rl.has(l.id)), remoteLeave),
          requests: unionById(local.requests.filter(r => r.status !== "pending" || rr.has(r.id)), remoteReq),
          notifications: unionById(local.notifications, remoteNotifications),
        };
      } else if (role === "faculty" && (pending || outbox.newLeave.size || outbox.cancelLeave.size || outbox.newReq.size || outbox.cancelReq.size)) {
        // Server copy (with the HOD's decisions) + my unsent applications − my unsent withdrawals.
        const remoteReq = Array.isArray(remote.requests) ? remote.requests : [];
        const remoteLeaveIds = new Set(remoteLeave.map(l => l.id));
        const remoteReqIds = new Set(remoteReq.map(r => r.id));
        data = {
          ...shared, ...(collegeConfig ? { collegeConfig } : {}),
          leaveEntries: [
            ...remoteLeave.filter(l => !outbox.cancelLeave.has(l.id)),
            ...local.leaveEntries.filter(l => outbox.newLeave.has(l.id) && !remoteLeaveIds.has(l.id)),
          ],
          requests: [
            ...remoteReq.filter(r => !outbox.cancelReq.has(r.id)),
            ...local.requests.filter(r => outbox.newReq.has(r.id) && !remoteReqIds.has(r.id)),
          ],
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
        if (role === "hod" && remoteEmpty && hasLocalData() && !otherRolesCopy) {
          // First upload: the server is empty and this HOD device already has the college data.
          pending = true;
        } else {
          applyRemote(remote);
        }
        loadedOnce = true;
        otherRolesCopy = false;
        localStorage.setItem(COPY_KEY, role || "");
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
          const sent = {
            newLeave: [...outbox.newLeave], cancelLeave: [...outbox.cancelLeave],
            newReq: [...outbox.newReq], cancelReq: [...outbox.cancelReq],
          };
          const result = await syncAPI.savePersonal({
            newLeave: st.leaveEntries.filter(l => outbox.newLeave.has(l.id)),
            cancelLeaveIds: sent.cancelLeave,
            newRequests: st.requests.filter(r => outbox.newReq.has(r.id)),
            cancelRequestIds: sent.cancelReq,
            notifications: st.notifications.filter(n => !n.isRead || n.forRole !== "faculty").slice(0, 50),
          });
          // Clear only what was sent (new changes made meanwhile stay queued).
          sent.newLeave.forEach(id => outbox.newLeave.delete(id));
          sent.cancelLeave.forEach(id => outbox.cancelLeave.delete(id));
          sent.newReq.forEach(id => outbox.newReq.delete(id));
          sent.cancelReq.forEach(id => outbox.cancelReq.delete(id));
          if (result && typeof result.version === "number") version = result.version;
          // Pick up the server copy (e.g. HOD decisions) right away.
          window.setTimeout(() => { void load(); }, 300);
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
        : (state.leaveEntries !== prev.leaveEntries || state.notifications !== prev.notifications || state.requests !== prev.requests);
      if (!changed) return;
      if (role === "faculty") {
        if (state.leaveEntries !== prev.leaveEntries) trackOwn(state.leaveEntries, prev.leaveEntries, outbox.newLeave, outbox.cancelLeave);
        if (state.requests !== prev.requests) trackOwn(state.requests, prev.requests, outbox.newReq, outbox.cancelReq);
      }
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
              <Route path="/open" element={<OpenApp />} />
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
