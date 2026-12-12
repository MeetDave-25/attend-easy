import { useEffect, useState } from "react";
import { KeyRound, RefreshCw, CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authAPI } from "@/lib/api";
import { useTimetableStore } from "@/store/timetableStore";

type Account = { email: string; role: string; facultyId?: string | null };

/**
 * HOD view of teacher logins: teachers sign in with their email + the default password
 * (created automatically when the workspace is saved to the server), and can be reset here.
 */
const FacultyLoginsPanel = () => {
  const { faculty, currentUser } = useTimetableStore();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [defaultPassword, setDefaultPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const offline = !currentUser || currentUser.id.startsWith("local-") || currentUser.role !== "hod";

  const load = async () => {
    try {
      const data = await authAPI.getAccounts();
      setAccounts(data.accounts);
      setDefaultPassword(data.facultyDefaultPassword);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load accounts");
    }
  };
  useEffect(() => { if (!offline) void load(); }, [offline, faculty.length]);

  if (offline) return null;

  const hasAccount = (email: string) => accounts?.some(a => a.role === "faculty" && a.email.toLowerCase() === email.trim().toLowerCase());
  const ready = faculty.filter(f => hasAccount(f.email)).length;

  const reset = async (email: string, name: string) => {
    if (!confirm(`Reset ${name}'s password to the default?`)) return;
    try {
      const { password } = await authAPI.resetPassword(email);
      toast.success(`${name} can now sign in with: ${password}`, { duration: 10000 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reset the password");
    }
  };

  return (
    <div className="bg-card border border-border rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-accent text-primary"><KeyRound className="h-5 w-5" /></div>
          <div>
            <p className="font-semibold">Teacher logins</p>
            <p className="text-sm text-muted-foreground">
              Each teacher signs in with <strong className="text-foreground">their email</strong> and the first password{" "}
              <strong className="text-foreground font-mono">{defaultPassword || "…"}</strong>. Ask them to change it after signing in.
            </p>
            {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            {accounts ? `${ready} of ${faculty.length} ready` : "Checking…"}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void load()} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => setOpen(o => !o)}>{open ? "Hide" : "Show list"}</Button>
        </div>
      </div>
      {open && (
        <ul className="mt-4 divide-y divide-border">
          {faculty.map(f => {
            const ok = hasAccount(f.email);
            return (
              <li key={f.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{f.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{f.email}</span>
                </span>
                {ok ? (
                  <>
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> Can sign in</span>
                    <Button size="sm" variant="ghost" onClick={() => void reset(f.email, f.name)}>Reset password</Button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" /> Created after the next save to the server</span>
                )}
              </li>
            );
          })}
          {faculty.length === 0 && <li className="py-3 text-sm text-muted-foreground">Add faculty first.</li>}
        </ul>
      )}
    </div>
  );
};

export default FacultyLoginsPanel;
