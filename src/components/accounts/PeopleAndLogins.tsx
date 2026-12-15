import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { Download, FileSpreadsheet, KeyRound, Search, ShieldCheck, Trash2, Upload, UserPlus, Users, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authAPI, studentsAPI } from "@/lib/api";
import { useTimetableStore } from "@/store/timetableStore";
import FacultyLoginsPanel from "@/components/faculty/FacultyLoginsPanel";
import { saveWorkbook } from "@/lib/fileSave";

type Account = { id: string; name: string; email: string; role: "hod" | "faculty" | "student"; studentId?: string | null };
type StudentRow = { id: string; name: string; roll_number: string; email: string; year: number; semester?: number | null; division?: string | null; batch?: string | null };
type ImportRow = { name: string; rollNumber: string; email: string; year?: number; semester?: number; division?: string; batch?: string };

const DEMO_EMAILS = ["admin@attend.com", "faculty@attend.com", "student@attend.com"];

const pick = (row: Record<string, unknown>, keys: string[]) => {
  const norm = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ""), v]));
  for (const k of keys) { const v = norm[k.toLowerCase().replace(/[^a-z]/g, "")]; if (v !== undefined && String(v).trim() !== "") return String(v).trim(); }
  return "";
};

/**
 * HOD page: who can sign in.
 *  1. Admin (HOD) accounts — create your own, remove the demo ones
 *  2. Teacher logins — created automatically from the Faculty list
 *  3. Students — import from Excel; each student signs in with email + roll number
 */
const PeopleAndLogins = () => {
  const { currentUser } = useTimetableStore();
  const offline = !currentUser || currentUser.id.startsWith("local-");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [hod, setHod] = useState({ name: "", email: "", password: "" });
  const [preview, setPreview] = useState<ImportRow[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ added: number; updated: number; loginsCreated: number; errors: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    if (offline) return;
    setLoading(true);
    try {
      const [acc, st] = await Promise.all([authAPI.getAccounts(), studentsAPI.getAll() as Promise<{ data?: StudentRow[] }>]);
      setAccounts(acc.accounts as Account[]);
      setStudents(Array.isArray(st?.data) ? st.data : []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load accounts");
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [offline]);

  const hods = accounts.filter(a => a.role === "hod");
  const demoActive = accounts.filter(a => DEMO_EMAILS.includes(a.email.toLowerCase()));
  const studentLogin = (s: StudentRow) => accounts.find(a => a.role === "student" && (a.studentId === s.id || a.email.toLowerCase() === s.email.toLowerCase()));
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter(s => !q || [s.name, s.roll_number, s.email, s.division, s.batch].some(v => String(v || "").toLowerCase().includes(q)));
  }, [students, search]);

  const createHod = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await authAPI.createAccount({ ...hod, role: "hod" });
      toast.success(`HOD account created for ${hod.email}. Sign out and sign in with it.`);
      setHod({ name: "", email: "", password: "" });
      void load();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Could not create the account"); }
  };

  const remove = async (a: Account) => {
    if (!confirm(`Remove the login for ${a.email}? They will not be able to sign in.`)) return;
    try { await authAPI.deleteAccount(a.id); toast.success("Login removed"); void load(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Could not remove the account"); }
  };

  const reset = async (email: string, name: string) => {
    if (!confirm(`Reset ${name}'s password?`)) return;
    try { const { password } = await authAPI.resetPassword(email); toast.success(`${name} can now sign in with: ${password}`, { duration: 10000 }); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Could not reset the password"); }
  };

  const removeStudent = async (s: StudentRow) => {
    if (!confirm(`Remove ${s.name} (${s.roll_number}) and their login?`)) return;
    try { await studentsAPI.delete(s.id); toast.success("Student removed"); void load(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Could not remove the student"); }
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.json_to_sheet([
      { Name: "Riya Patel", "Roll Number": "24BCA001", Email: "riya.patel@ljcca.edu", Year: 2, Semester: 3, Division: "A", Batch: "B1" },
      { Name: "Aarav Shah", "Roll Number": "24BCA002", Email: "aarav.shah@ljcca.edu", Year: 2, Semester: 3, Division: "A", Batch: "B2" },
    ]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Students");
    void saveWorkbook(wb, "students-template.xlsx");
  };

  const readFile = async (file: File) => {
    setImportResult(null);
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
    const parsed: ImportRow[] = rows.map(r => ({
      name: pick(r, ["Name", "Student Name"]),
      rollNumber: pick(r, ["Roll Number", "Roll No", "Roll", "Enrollment", "Enrollment No"]),
      email: pick(r, ["Email", "Email ID", "Student Email"]).toLowerCase(),
      year: Number(pick(r, ["Year"])) || undefined,
      semester: Number(pick(r, ["Semester", "Sem"])) || undefined,
      division: pick(r, ["Division", "Div"]).toUpperCase() || undefined,
      batch: pick(r, ["Batch"]).toUpperCase() || undefined,
    })).filter(r => r.name || r.rollNumber || r.email);
    if (parsed.length === 0) return toast.error("No student rows found. Use the template columns: Name, Roll Number, Email, Year, Semester, Division, Batch.");
    setPreview(parsed);
  };

  const runImport = async () => {
    if (!preview) return;
    setImporting(true);
    try {
      const result = await studentsAPI.bulkImport(preview);
      setImportResult(result);
      toast.success(`${result.added} added, ${result.updated} updated, ${result.loginsCreated} logins created`);
      setPreview(null);
      void load();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Import failed"); }
    finally { setImporting(false); if (fileRef.current) fileRef.current.value = ""; }
  };

  if (offline) {
    return (
      <div className="space-y-4">
        <div><h2 className="section-title">People &amp; Logins</h2><p className="section-subtitle">Who can sign in to the college app.</p></div>
        <div className="bg-card border border-border rounded-2xl p-6 text-sm text-muted-foreground">
          You are in the offline demo. Sign in with your college HOD account to create logins and import students.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="section-title">People &amp; Logins</h2>
        <p className="section-subtitle">Who can sign in: admins, teachers and students.</p>
      </div>

      {demoActive.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/20 p-4 text-sm">
          <p className="font-semibold flex items-center gap-2 text-amber-800 dark:text-amber-300"><AlertTriangle className="h-4 w-4" /> Demo accounts are still active</p>
          <p className="text-muted-foreground mt-1">
            They use the public password <span className="font-mono">password123</span>. Create your own HOD account below, sign in with it, then remove these:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {demoActive.map(a => (
              <Button key={a.id} size="sm" variant="outline" disabled={a.id === currentUser?.id} onClick={() => void remove(a)}
                title={a.id === currentUser?.id ? "You are signed in with this account — sign in with your own HOD account first" : undefined}>
                <Trash2 className="h-3.5 w-3.5 mr-1.5" /> {a.email}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* 1. Admin accounts */}
      <section className="bg-card border border-border rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-1"><ShieldCheck className="h-5 w-5 text-primary" /><h3 className="font-bold">Admin (HOD) accounts</h3></div>
        <p className="text-sm text-muted-foreground mb-4">Admins manage the timetable, faculty, students and logins.</p>
        <ul className="divide-y divide-border mb-4">
          {hods.map(a => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="flex-1 min-w-0"><span className="font-medium">{a.name}</span> <span className="text-muted-foreground">· {a.email}</span>
                {a.id === currentUser?.id && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs text-primary">you</span>}</span>
              {a.id !== currentUser?.id && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => void remove(a)}>Remove</Button>}
            </li>
          ))}
        </ul>
        <form onSubmit={createHod} className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5"><Label>Name</Label><Input value={hod.name} onChange={e => setHod({ ...hod, name: e.target.value })} placeholder="e.g. Dr. Mehta (HOD)" required /></div>
          <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={hod.email} onChange={e => setHod({ ...hod, email: e.target.value })} placeholder="hod@ljcca.edu" required /></div>
          <div className="space-y-1.5"><Label>Password (min 6)</Label><Input type="password" value={hod.password} onChange={e => setHod({ ...hod, password: e.target.value })} minLength={6} required autoComplete="new-password" /></div>
          <Button type="submit" className="gap-2"><UserPlus className="h-4 w-4" /> Add HOD</Button>
        </form>
      </section>

      {/* 2. Teacher logins */}
      <FacultyLoginsPanel />

      {/* 3. Students */}
      <section className="bg-card border border-border rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" /><h3 className="font-bold">Students</h3></div>
            <p className="text-sm text-muted-foreground mt-1">
              Import from Excel. Each student signs in with <strong className="text-foreground">their email</strong> and <strong className="text-foreground">roll number</strong> as the first password,
              and sees the timetable of their semester, division (and batch for practicals).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="gap-2" onClick={downloadTemplate}><Download className="h-4 w-4" /> Template</Button>
            <Button size="sm" className="gap-2" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Import Excel</Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />
          </div>
        </div>

        {preview && (
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-sm">
            <p className="font-semibold flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-primary" /> {preview.length} students ready to import</p>
            <p className="text-muted-foreground mt-1">First rows: {preview.slice(0, 3).map(r => `${r.name} (${r.rollNumber || "no roll no."})`).join(", ")}{preview.length > 3 ? "…" : ""}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => void runImport()} disabled={importing}>{importing ? "Importing…" : "Import and create logins"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {importResult && (
          <div className="rounded-xl border border-border p-4 text-sm">
            <p className="font-semibold">{importResult.added} added · {importResult.updated} updated · {importResult.loginsCreated} logins created</p>
            {importResult.errors.length > 0 && (
              <ul className="mt-2 text-xs text-red-600 space-y-0.5 max-h-32 overflow-y-auto">{importResult.errors.map(e => <li key={e}>{e}</li>)}</ul>
            )}
          </div>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search by name, roll number, email, division or batch" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="text-xs text-muted-foreground">{loading ? "Loading…" : `${filtered.length} of ${students.length} students`}</div>
        <ul className="divide-y divide-border max-h-[420px] overflow-y-auto">
          {filtered.map(s => {
            const login = studentLogin(s);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{s.name}</span> <span className="text-muted-foreground">· {s.roll_number}</span>
                  <span className="block truncate text-xs text-muted-foreground">{s.email} · Sem {s.semester ?? "—"} · Div {s.division ?? "—"}{s.batch ? ` · ${s.batch}` : ""}</span>
                </span>
                <span className={`text-xs ${login ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>{login ? "Can sign in" : "No login"}</span>
                {login && <Button size="sm" variant="ghost" onClick={() => void reset(s.email, s.name)}><KeyRound className="h-3.5 w-3.5 mr-1" />Reset</Button>}
                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => void removeStudent(s)} aria-label={`Remove ${s.name}`}><Trash2 className="h-3.5 w-3.5" /></Button>
              </li>
            );
          })}
          {!loading && students.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No students yet — download the template, fill it in and import it.</li>}
        </ul>
      </section>
    </div>
  );
};

export default PeopleAndLogins;
