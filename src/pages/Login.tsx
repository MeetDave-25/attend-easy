import { useEffect, useState } from "react";
import { BRAND, BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import { motion } from "framer-motion";
import { useTimetableStore } from "@/store/timetableStore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Calendar, User, Lock, ArrowRight, Activity, ShieldCheck, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { authAPI, healthCheck } from "@/lib/api";
import { InstallAppButton } from "@/components/shared/InstallApp";
import MadeBy from "@/components/shared/MadeBy";

const Login = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  /** Message shown on the form (stays visible, unlike a toast). */
  const [formError, setFormError] = useState<string | null>(null);
  /** The free server sleeps when idle; wake it as soon as the page opens. */
  const [server, setServer] = useState<"waking" | "ready" | "offline">("waking");
  useEffect(() => {
    let cancelled = false;
    const started = Date.now();
    const ping = async () => {
      try { await healthCheck(); if (!cancelled) setServer("ready"); }
      catch { if (!cancelled) { // One patient request, then a few spaced retries (many quick ones get the server's wake-up blocked).
        if (Date.now() - started < 180_000) window.setTimeout(ping, 20_000); else setServer("offline"); } }
    };
    void ping();
    return () => { cancelled = true; };
  }, []);
  const { setCurrentUser, collegeConfig } = useTimetableStore();
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setFormError(null);

    try {
      // 1. Try real backend first
      const { user } = await authAPI.login(email, password);
      setCurrentUser(user);
      toast.success(`Welcome back, ${user.name}`);
      navigate(user.role === "student" ? "/student" : "/app");
    } catch (backendError) {
      // 2. Explain what went wrong (server asleep / unreachable, or wrong details)
      const status = (backendError as { status?: number })?.status;
      const isNetworkError = (typeof status === "number" && (status >= 500 || status === 429)) ||
        (backendError instanceof Error &&
        (backendError.message.includes("No response from server") ||
         backendError.message.includes("timeout") ||
         backendError.message.includes("Network Error") ||
         backendError.message.includes("ECONNREFUSED")));

      if (isNetworkError) {
        // Server not reachable (or still waking up). No offline login: every account lives on the
        // server, so whatever the admin adds is the same on every phone and computer.
        setFormError("The server is not answering yet. On the free plan it can take up to a minute to wake up — please wait a moment and press Sign In again.");
      } else if (status === 401) {
        setFormError("Wrong email or password. Teachers: use your college email and the password from the HOD. Students: your email and your roll number.");
      } else {
        setFormError(backendError instanceof Error ? backendError.message : "Unable to sign in");
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-page min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden">

      <motion.div 
        initial={{ y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="w-full max-w-5xl grid md:grid-cols-[1fr_minmax(360px,420px)] gap-6 md:gap-8 items-stretch"
      >
        <section className="brand-hero relative overflow-hidden rounded-3xl p-8 md:p-10 hidden md:flex flex-col justify-between min-h-[520px]">
          <div className="relative z-10 flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-white/70">
            <span className="w-1.5 h-1.5 rounded-full bg-[hsl(350_85%_55%)]" /> {BRAND.short} · CAMPUS
          </div>
          <div className="relative z-10 flex flex-col items-center text-center gap-5">
            <div className="rounded-[28px] bg-white/95 p-4 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.45)]">
              <BrandLogo size={150} />
            </div>
            <div>
              <h1 className="text-4xl font-extrabold tracking-tight">{collegeDisplayName(collegeConfig.collegeName)}</h1>
              <p className="mt-2 text-white/75">Smart Timetable &amp; Attendance</p>
            </div>
          </div>
          <div className="relative z-10 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-white/70">
            <span className="inline-flex items-center gap-1.5"><Calendar size={14} /> Clash-free timetables</span>
            <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} /> Secure access</span>
            <span className="inline-flex items-center gap-1.5"><Activity size={14} /> Live updates</span>
          </div>
        </section>

        <div className="glass-card rounded-3xl p-7 md:p-8 space-y-5 self-center w-full">
          <div className="text-center">
            <BrandLogo size={72} className="mx-auto mb-3" />
            <h1 className="text-2xl font-bold tracking-tight mb-1">Welcome back</h1>
            <p className="text-muted-foreground text-sm">
              Sign in to {collegeDisplayName(collegeConfig.collegeName)} Smart Timetable
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">Email Address</Label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input 
                  id="email" 
                  type="email" 
                  placeholder="your.email@college.edu" 
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-9 h-12"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <Label htmlFor="password">Password</Label>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input 
                  id="password" 
                  type="password" 
                  placeholder="••••••••" 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9 h-12"
                  required
                />
              </div>
            </div>

            <Button 
              type="submit" 
              variant="gradient" 
              size="lg" 
              className="w-full h-12 text-base font-semibold group mt-4"
              disabled={isLoading}
            >
              {isLoading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  Sign In 
                  <ArrowRight className="w-4 h-4 ml-2 group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </Button>

            {formError && (
              <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{formError}</span>
              </div>
            )}
            <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              {server === "waking" && <><Loader2 className="h-3 w-3 animate-spin" /> Connecting to the college server…</>}
              {server === "ready" && <><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Server ready</>}
              {server === "offline" && <><span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Server not reachable — check your internet and try again</>}
            </p>
          </form>

          {/* ── Install as an app (PWA) ── */}
          <InstallAppButton className="w-full" label="Install the app on this phone" />

        </div>
      </motion.div>
      <MadeBy className="mt-5" />
    </div>
  );
};

export default Login;
