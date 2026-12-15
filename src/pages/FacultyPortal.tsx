import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bell, CalendarDays, CalendarX2, Clock3, LogOut, UserCheck, CalendarRange, XCircle, CheckCircle2, UserRound, Send, MessageSquarePlus, Download, CalendarPlus, Printer, BookOpen, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { notificationsForUser } from "@/lib/notifications";
import { authAPI } from "@/lib/api";
import { useTimetableStore } from "@/store/timetableStore";
import { BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import { cn, formatTime } from "@/lib/utils";
import { LeaveType, Request, RequestStatus, TimetableEntry } from "@/types";
import { Textarea } from "@/components/ui/textarea";
import ChangePasswordDialog from "@/components/shared/ChangePasswordDialog";
import { LEAVE_TYPES, LeaveApplication, REQUEST_TYPES, groupLeave, leaveTypeLabel, prettyDay, prettyRange, requestTypeLabel } from "@/lib/leave";
import { describeAvailability } from "@/lib/facultyAvailability";
import { downloadIcs, printWeek } from "@/lib/myTimetableExport";

const StatusBadge = ({ status }: { status: RequestStatus }) => (
  <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold",
    status === "approved" && "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
    status === "pending" && "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    status === "rejected" && "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300")}>
    {status === "approved" ? "Approved" : status === "pending" ? "Pending" : "Rejected"}
  </span>
);
import { dateOfWeekdayThisWeek, isoDate, leaveOn, lectureStateOn, weekdayOf } from "@/lib/dailyStatus";

const minutesFromTime = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

type Tab = "today" | "week" | "leave" | "me";
interface Lecture { entry: TimetableEntry; substituteFor?: string }

/** Faculty: today's classes, the full week, and applying for leave (lectures are removed automatically). */
const FacultyPortal = () => {
  const {
    currentUser, setCurrentUser, faculty, subjects, classrooms, semesters, timetableEntries, notifications,
    substitutions, collegeConfig, leaveEntries, addLeave, deleteLeave, addNotification,
    requests, addRequest, deleteRequest,
  } = useTimetableStore();
  const [now, setNow] = useState(() => new Date());
  // Tab lives in the address (?tab=week) so the phone bottom bar can switch it.
  const [params, setParams] = useSearchParams();
  const tab: Tab = (["today", "week", "leave", "me"] as const).includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : "today";
  const setTab = (t: Tab) => setParams(t === "today" ? {} : { tab: t });
  const todayIso = isoDate(now);
  const today = weekdayOf(todayIso);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const me = faculty.find((m) => m.id === currentUser?.facultyId)
    || faculty.find((m) => m.email.toLowerCase() === currentUser?.email?.toLowerCase());
  const ctx = { leaves: leaveEntries, substitutions, config: collegeConfig };

  /** My lectures on a date: own lectures (minus ones moved to a substitute) + substitute duties. */
  const lecturesOn = (iso: string): Lecture[] => {
    if (!me) return [];
    const day = weekdayOf(iso);
    const seen = new Set<string>();
    const own: Lecture[] = timetableEntries
      .filter((e) => e.facultyId === me.id && e.day === day)
      .filter((e) => { const k = e.groupKey ? `${e.groupKey}|${e.startTime}` : e.id; if (seen.has(k)) return false; seen.add(k); return true; })
      .map((entry) => ({ entry }));
    const duties: Lecture[] = substitutions
      .filter(s => s.date === iso && s.substituteFacultyId === me.id)
      .map(s => ({ entry: timetableEntries.find(e => e.id === s.entryId)!, substituteFor: faculty.find(f => f.id === s.originalFacultyId)?.name }))
      .filter(l => l.entry);
    return [...own, ...duties].sort((a, b) => a.entry.startTime.localeCompare(b.entry.startTime));
  };

  const todayLectures = lecturesOn(todayIso);
  const myLeaveToday = me ? leaveOn(me.id, todayIso, leaveEntries) : undefined;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const activeToday = todayLectures.filter(l => lectureStateOn(l.entry, todayIso, ctx).state !== "cancelled" || l.substituteFor);
  const upcoming = myLeaveToday ? undefined : activeToday.find((l) => minutesFromTime(l.entry.endTime) >= nowMin);
  const updates = notificationsForUser(notifications, currentUser, now).slice(0, 5);

  const details = (entry: TimetableEntry) => {
    const subject = subjects.find((s) => s.id === entry.subjectId);
    const room = classrooms.find((r) => r.id === entry.classroomId);
    const semester = semesters.find((s) => s.id === entry.semesterId);
    const division = semester?.divisions.find((d) => d.id === entry.divisionId);
    return { subject, room, semester, division };
  };

  // ---- Leave application ----
  const [from, setFrom] = useState(todayIso);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [leaveType, setLeaveType] = useState<LeaveType>("casual");
  const myApplications = useMemo(() => (me ? groupLeave(leaveEntries.filter(l => l.facultyId === me.id)) : []), [leaveEntries, me]);
  const pendingCount = myApplications.filter(a => a.status === "pending").length;
  const yearStart = `${now.getFullYear()}-01-01`;
  const approvedThisYear = (t: LeaveType) => me ? leaveEntries.filter(l => l.facultyId === me.id && l.status === "approved" && (l.leaveType || "other") === t && l.date >= yearStart).length : 0;

  /** Working days in the range that don't already have leave (pending or approved). */
  const daysInRange = () => {
    if (!me) return [] as string[];
    const start = new Date(`${from}T00:00`);
    const end = new Date(`${(to || from)}T00:00`);
    if (Number.isNaN(start.getTime()) || end < start) return [];
    const holidays = new Set((collegeConfig.holidays || []).map(h => h.date));
    const taken = new Set(leaveEntries.filter(l => l.facultyId === me.id && l.status !== "rejected").map(l => l.date.slice(0, 10)));
    const dates: string[] = [];
    for (const d = new Date(start); d <= end && dates.length < 60; d.setDate(d.getDate() + 1)) {
      const iso = isoDate(d);
      if (!collegeConfig.workingDays.includes(weekdayOf(iso)) || holidays.has(iso) || taken.has(iso)) continue;
      dates.push(iso);
    }
    return dates;
  };
  const rangeDays = daysInRange();
  const rangeLectures = rangeDays.reduce((n, iso) => n + lecturesOn(iso).filter(l => !l.substituteFor).length, 0);

  const applyLeave = () => {
    if (!me) return;
    if (to && to < from) return toast.error("'To' must be on or after 'From'");
    if (!reason.trim()) return toast.error("Please write a reason for the HOD");
    if (rangeDays.length === 0) return toast.info("No working days in that range (or you already applied for them).");
    const groupId = `leave-${Date.now().toString(36)}`;
    const appliedAt = new Date().toISOString();
    for (const iso of rangeDays) addLeave({ facultyId: me.id, date: iso, reason: reason.trim(), status: "pending", leaveType, groupId, appliedAt });
    const when = prettyRange(rangeDays[0], rangeDays[rangeDays.length - 1]);
    addNotification({
      type: "system",
      title: `Leave application · ${me.name}`,
      message: `${leaveTypeLabel(leaveType)} · ${when} (${rangeDays.length} day${rangeDays.length === 1 ? "" : "s"}, ${rangeLectures} lecture${rangeLectures === 1 ? "" : "s"}) — ${reason.trim()}. Approve or reject in Leave & Substitutes.`,
      forRole: "hod",
    });
    toast.success(`Application sent for ${when}. You'll be notified when the HOD decides.`);
    setReason(""); setTo("");
  };

  const withdraw = (app: LeaveApplication) => {
    const label = app.status === "pending" ? "Withdraw this application?" : "Cancel this leave? Your lectures come back on those days.";
    if (!confirm(label)) return;
    const futureDays = app.days.filter(d => app.status === "pending" || d.date.slice(0, 10) >= todayIso);
    futureDays.forEach(d => deleteLeave(d.id));
    if (app.status === "approved" && me) {
      addNotification({ type: "system", title: `${me.name} cancelled leave`, message: `${prettyRange(futureDays[0].date, futureDays[futureDays.length - 1].date)} — they will take their lectures. Remove any substitutes you arranged.`, forRole: "hod" });
    }
    toast.success(app.status === "pending" ? "Application withdrawn" : "Leave cancelled — your lectures are back");
  };

  // ---- Requests to the HOD ----
  const [reqType, setReqType] = useState<Request["type"]>("time_change");
  const [reqEntry, setReqEntry] = useState("");
  const [reqDate, setReqDate] = useState(todayIso);
  const [reqText, setReqText] = useState("");
  const myRequests = useMemo(() => (me ? requests.filter(r => r.facultyId === me.id && r.type !== "leave") : [])
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")), [requests, me]);
  const myWeekly = useMemo(() => me ? timetableEntries.filter(e => e.facultyId === me.id)
    .sort((a, b) => collegeConfig.workingDays.indexOf(a.day) - collegeConfig.workingDays.indexOf(b.day) || a.startTime.localeCompare(b.startTime)) : [],
  [timetableEntries, me, collegeConfig.workingDays]);
  const lectureLabel = (e: TimetableEntry) => { const d = details(e); return `${e.day.slice(0, 3)} ${formatTime(e.startTime)} · ${d.subject?.name || "Lecture"} · Sem ${d.semester?.number ?? "?"}-${d.division?.name ?? "?"}${e.batch ? ` ${e.batch}` : ""}`; };

  const sendRequest = () => {
    if (!me) return;
    if (reqText.trim().length < 5) return toast.error("Please describe what you need");
    const entry = myWeekly.find(e => e.id === reqEntry);
    addRequest({ facultyId: me.id, type: reqType, status: "pending", reason: reqText.trim(), date: reqDate, timetableEntryId: entry?.id });
    addNotification({
      type: "system",
      title: `Request from ${me.name}`,
      message: `${requestTypeLabel(reqType)}${entry ? ` · ${lectureLabel(entry)}` : ""} — ${reqText.trim()}`,
      forRole: "hod",
    });
    toast.success("Request sent to the HOD");
    setReqText(""); setReqEntry("");
  };

  // ---- Me ----
  const mySubjects = me ? subjects.filter(sub => sub.facultyId === me.id || me.subjectIds?.includes(sub.id)) : [];
  const weeklyCount = new Set(myWeekly.map(e => (e.groupKey ? `${e.groupKey}|${e.day}|${e.startTime}` : e.id))).size;
  const upcomingDuties = useMemo(() => {
    if (!me) return [];
    return substitutions
      .filter(x => x.substituteFacultyId === me.id && x.date >= todayIso)
      .map(x => ({ x, entry: timetableEntries.find(e => e.id === x.entryId), forName: faculty.find(f => f.id === x.originalFacultyId)?.name }))
      .filter(d => d.entry)
      .sort((a, b) => a.x.date.localeCompare(b.x.date) || a.entry!.startTime.localeCompare(b.entry!.startTime));
  }, [substitutions, timetableEntries, faculty, me, todayIso]);
  const exportLectures = myWeekly.map(entry => { const d = details(entry); return { entry, subject: `${d.subject?.name || "Lecture"}${entry.batch ? ` (${entry.batch})` : ""}`, place: `Sem ${d.semester?.number ?? "?"} Div ${d.division?.name ?? "?"} · Room ${d.room?.roomNumber || "—"}` }; });

  const LectureRow = ({ entry, substituteFor, iso, compact }: Lecture & { iso: string; compact?: boolean }) => {
    const d = details(entry);
    const st = lectureStateOn(entry, iso, ctx);
    const cancelled = !substituteFor && st.state === "cancelled";
    const coveredBy = !substituteFor && st.state === "substitute" ? faculty.find(f => f.id === st.substituteId)?.name : undefined;
    const isNow = iso === todayIso && minutesFromTime(entry.startTime) <= nowMin && nowMin < minutesFromTime(entry.endTime);
    return (
      <li className={cn("flex flex-col gap-1.5 rounded-xl border p-3", !compact && "sm:flex-row sm:items-center",
        isNow && !cancelled ? "border-primary bg-primary/5" : "border-border", (cancelled || coveredBy) && "opacity-70")}>
        <div className={compact ? "" : "sm:w-36"}>
          <p className={cn("font-semibold tabular-nums text-sm", cancelled && "line-through")}>{formatTime(entry.startTime)} – {formatTime(entry.endTime)}</p>
          {isNow && !cancelled && <span className="text-xs font-bold text-[hsl(350_80%_44%)]">● NOW</span>}
        </div>
        <div className="min-w-0 flex-1">
          <p className={cn("font-semibold text-sm", cancelled && "line-through")}>
            {d.subject?.name || "Subject"}{entry.batch ? ` · ${entry.batch}` : ""}
            {substituteFor && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"><UserCheck className="h-3 w-3" />for {substituteFor}</span>}
          </p>
          <p className="text-xs text-muted-foreground">Sem {d.semester?.number || "—"} · Div {d.division?.name || "—"} · Room {d.room?.roomNumber || "—"}</p>
          {cancelled && <p className="text-xs font-medium text-[hsl(350_80%_44%)]">Removed — you are on leave</p>}
          {coveredBy && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">Taken by {coveredBy}</p>}
        </div>
      </li>
    );
  };

  const tabs: { id: Tab; label: string; icon: typeof CalendarDays }[] = [
    { id: "today", label: "Today", icon: CalendarDays },
    { id: "week", label: "My week", icon: CalendarRange },
    { id: "leave", label: "Leave", icon: CalendarX2 },
    { id: "me", label: "Me", icon: UserRound },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5 animate-fade-in">
      <section className="brand-hero relative overflow-hidden rounded-2xl p-4 sm:p-6">
        <div className="relative z-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="hidden sm:block rounded-2xl bg-white/95 p-2"><BrandLogo size={56} /></div>
            <div>
              <p className="text-sm text-white/70">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {collegeDisplayName(collegeConfig.collegeName)}</p>
              <h1 className="mt-1 text-xl sm:text-2xl md:text-3xl font-bold leading-tight">Hello, {me?.name || currentUser?.name || "Faculty"}</h1>
              <p className="mt-1 text-sm text-white/80 flex items-center gap-1.5">
                {myLeaveToday
                  ? <><XCircle className="h-4 w-4" /> Marked absent today (on leave)</>
                  : <><CheckCircle2 className="h-4 w-4" /> Present today</>}
              </p>
            </div>
          </div>
          <div className="flex sm:block items-center gap-3 rounded-2xl bg-white/12 border border-white/15 px-4 py-2.5 sm:px-5 sm:py-3 sm:text-center">
            <p className="text-2xl sm:text-3xl font-bold">{myLeaveToday ? 0 : activeToday.length}</p>
            <p className="text-xs uppercase tracking-wide text-white/70">Classes today</p>
          </div>
        </div>
      </section>

      {!me ? (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          Your login is not linked to a faculty record. Ask the HOD to use the same email address as your faculty profile.
        </div>
      ) : (
        <>
          <div className="hidden lg:inline-flex rounded-xl border border-border bg-card p-1 shadow-[var(--shadow-3d)]">
            {tabs.map(t => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={cn("inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
                  tab === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                <t.icon className="h-4 w-4" />{t.label}
              </button>
            ))}
          </div>

          {tab === "today" && (
            <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
              <section className="bg-card p-5">
                <div className="mb-4 flex items-center gap-2"><CalendarDays className="h-5 w-5 text-primary" /><h2 className="font-bold">Today · {today}</h2></div>
                {todayLectures.length === 0
                  ? <p className="py-8 text-center text-sm text-muted-foreground">No classes today.</p>
                  : <ol className="space-y-2.5">{todayLectures.map(l => <LectureRow key={l.entry.id + (l.substituteFor || "")} {...l} iso={todayIso} />)}</ol>}
              </section>
              <div className="space-y-5">
                <section className="bg-card p-5">
                  <div className="mb-3 flex items-center gap-2"><Clock3 className="h-5 w-5 text-primary" /><h2 className="font-bold">Next class</h2></div>
                  {upcoming ? (() => { const d = details(upcoming.entry); return (
                    <><p className="font-semibold">{d.subject?.name || "Subject"}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{formatTime(upcoming.entry.startTime)} · Room {d.room?.roomNumber || "—"}</p></>
                  ); })() : <p className="text-sm text-muted-foreground">{myLeaveToday ? "You are on leave today." : "No more classes today."}</p>}
                </section>
                <section className="bg-card p-5">
                  <div className="mb-3 flex items-center gap-2"><Bell className="h-5 w-5 text-primary" /><h2 className="font-bold">Updates</h2></div>
                  {updates.length
                    ? <div className="space-y-3">{updates.map((n) => <div key={n.id}><p className="text-sm font-semibold">{n.title}</p><p className="text-xs text-muted-foreground">{n.message}</p></div>)}</div>
                    : <p className="text-sm text-muted-foreground">No new announcements.</p>}
                </section>
              </div>
            </div>
          )}

          {tab === "week" && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {collegeConfig.workingDays.map(day => {
                const iso = dateOfWeekdayThisWeek(day, now);
                const list = lecturesOn(iso);
                const holiday = collegeConfig.holidays?.find(h => h.date === iso);
                return (
                  <section key={day} className={cn("bg-card p-4", day === today && "ring-2 ring-primary/40")}>
                    <div className="mb-3 flex items-baseline justify-between">
                      <h2 className="font-bold">{day}</h2>
                      <span className="text-xs text-muted-foreground">{new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · {list.length} class{list.length === 1 ? "" : "es"}</span>
                    </div>
                    {holiday ? <p className="text-sm text-muted-foreground">Holiday — {holiday.name}</p>
                      : list.length === 0 ? <p className="text-sm text-muted-foreground">Free day</p>
                      : <ol className="space-y-2">{list.map(l => <LectureRow key={l.entry.id + (l.substituteFor || "")} {...l} iso={iso} compact />)}</ol>}
                  </section>
                );
              })}
            </div>
          )}

          {tab === "leave" && (
            <div className="grid gap-5 lg:grid-cols-[400px_1fr]">
              <div className="space-y-5">
                <section className="bg-card p-5 space-y-4">
                  <div className="flex items-center gap-2"><CalendarX2 className="h-5 w-5 text-primary" /><h2 className="font-bold">Apply for leave</h2></div>
                  <p className="text-sm text-muted-foreground">Your application goes to the HOD. Your lectures are removed only after it is approved.</p>
                  <div className="space-y-1.5">
                    <Label>Type of leave</Label>
                    <div className="grid grid-cols-2 gap-2">
                      {LEAVE_TYPES.map(t => (
                        <button key={t.value} type="button" onClick={() => setLeaveType(t.value)} aria-pressed={leaveType === t.value}
                          className={cn("rounded-xl border px-3 py-2 text-sm font-medium text-left transition-colors",
                            leaveType === t.value ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted")}>
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5"><Label htmlFor="lv-from">From</Label><Input id="lv-from" type="date" value={from} min={todayIso} onChange={e => setFrom(e.target.value)} /></div>
                    <div className="space-y-1.5"><Label htmlFor="lv-to">To <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="lv-to" type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="lv-reason">Reason</Label>
                    <Textarea id="lv-reason" rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Fever, doctor advised rest" />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {rangeDays.length === 0 ? "No working days left in this range." : `${rangeDays.length} working day${rangeDays.length === 1 ? "" : "s"} · ${rangeLectures} lecture${rangeLectures === 1 ? "" : "s"} would need a substitute.`}
                  </p>
                  <Button onClick={applyLeave} className="w-full gap-2" disabled={rangeDays.length === 0}><Send className="h-4 w-4" /> Send application</Button>
                </section>

                <section className="bg-card p-5">
                  <h2 className="font-bold mb-3">Leave taken this year</h2>
                  <div className="grid grid-cols-2 gap-2">
                    {LEAVE_TYPES.map(t => (
                      <div key={t.value} className="rounded-xl border border-border p-3">
                        <p className="text-2xl font-bold tabular-nums">{approvedThisYear(t.value)}</p>
                        <p className="text-xs text-muted-foreground">{t.label} (days)</p>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <div className="space-y-5">
                <section className="bg-card p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="font-bold">My applications</h2>
                    {pendingCount > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{pendingCount} waiting</span>}
                  </div>
                  {myApplications.length === 0 ? <p className="text-sm text-muted-foreground">No leave applied yet.</p> : (
                    <ul className="space-y-2.5">
                      {myApplications.map(app => {
                        const canWithdraw = app.status === "pending" || (app.status === "approved" && app.to >= todayIso);
                        const lectures = app.days.reduce((n, d) => n + lecturesOn(d.date.slice(0, 10)).filter(x => !x.substituteFor).length, 0);
                        const covered = app.status === "approved" ? app.days.reduce((n, d) => n + lecturesOn(d.date.slice(0, 10)).filter(x => !x.substituteFor && lectureStateOn(x.entry, d.date.slice(0, 10), ctx).state === "substitute").length, 0) : 0;
                        return (
                          <li key={app.key} className="rounded-xl border border-border p-3.5">
                            <div className="flex items-start gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-sm">{prettyRange(app.from, app.to)} <span className="font-normal text-muted-foreground">· {app.days.length} day{app.days.length === 1 ? "" : "s"}</span></p>
                                <p className="text-xs text-muted-foreground mt-0.5">{leaveTypeLabel(app.leaveType)} · {app.reason}</p>
                                <p className="text-xs text-muted-foreground mt-0.5">{lectures} lecture{lectures === 1 ? "" : "s"}{app.status === "approved" && lectures ? ` · ${covered} covered by substitutes` : ""}</p>
                                {app.hodNote && <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs"><span className="font-semibold">HOD:</span> {app.hodNote}</p>}
                              </div>
                              <StatusBadge status={app.status} />
                            </div>
                            {canWithdraw && (
                              <div className="mt-2 flex justify-end">
                                <Button size="sm" variant="ghost" onClick={() => withdraw(app)}>{app.status === "pending" ? "Withdraw" : "Cancel leave"}</Button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section className="bg-card p-5 space-y-3">
                  <div className="flex items-center gap-2"><MessageSquarePlus className="h-5 w-5 text-primary" /><h2 className="font-bold">Request to HOD</h2></div>
                  <p className="text-sm text-muted-foreground">Need a lecture moved, a swap or something else? Send it here and track the answer.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label>What do you need?</Label>
                      <select value={reqType} onChange={e => setReqType(e.target.value as Request["type"])} className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm">
                        {REQUEST_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Lecture <span className="font-normal text-muted-foreground">(optional)</span></Label>
                      <select value={reqEntry} onChange={e => setReqEntry(e.target.value)} className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm">
                        <option value="">— None —</option>
                        {myWeekly.map(e => <option key={e.id} value={e.id}>{lectureLabel(e)}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5"><Label htmlFor="rq-date">From date</Label><Input id="rq-date" type="date" value={reqDate} min={todayIso} onChange={e => setReqDate(e.target.value)} /></div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="rq-text">Details</Label>
                      <Textarea id="rq-text" rows={3} value={reqText} onChange={e => setReqText(e.target.value)} placeholder="e.g. Please move my Monday 9:00 lecture to 11:00 — I have a university meeting every Monday morning." />
                    </div>
                  </div>
                  <Button onClick={sendRequest} variant="outline" className="w-full gap-2"><Send className="h-4 w-4" /> Send request</Button>
                  {myRequests.length > 0 && (
                    <ul className="divide-y divide-border pt-1">
                      {myRequests.map(r => {
                        const entry = timetableEntries.find(e => e.id === r.timetableEntryId);
                        return (
                          <li key={r.id} className="py-3 flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold">{requestTypeLabel(r.type)}</p>
                              {entry && <p className="text-xs text-muted-foreground">{lectureLabel(entry)}</p>}
                              <p className="text-xs text-muted-foreground mt-0.5">{r.reason}</p>
                              {r.hodNote && <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs"><span className="font-semibold">HOD:</span> {r.hodNote}</p>}
                            </div>
                            <div className="flex flex-col items-end gap-1">
                              <StatusBadge status={r.status} />
                              {r.status === "pending" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { deleteRequest(r.id); toast.success("Request withdrawn"); }}>Withdraw</Button>}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {tab === "me" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="bg-card p-5 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-lg font-bold text-primary">{me.name.split(" ").map(n => n[0]).join("").slice(0, 2)}</div>
                  <div className="min-w-0">
                    <p className="font-bold leading-tight">{me.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{me.designation}{me.department ? `, ${me.department}` : ""} · {me.type === "visiting" ? "Visiting" : "Permanent"}</p>
                    <p className="text-xs text-muted-foreground truncate">{me.email}</p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div className="rounded-xl border border-border p-3 text-center"><p className="text-xl font-bold tabular-nums">{weeklyCount}</p><p className="text-[11px] text-muted-foreground">Lectures / week</p></div>
                  <div className="rounded-xl border border-border p-3 text-center"><p className="text-xl font-bold tabular-nums">{me.weeklyLoad}</p><p className="text-[11px] text-muted-foreground">{me.type === "visiting" ? "Agreed / week" : "Normal load"}</p></div>
                  <div className="rounded-xl border border-border p-3 text-center"><p className="text-xl font-bold tabular-nums">{mySubjects.length}</p><p className="text-[11px] text-muted-foreground">Subjects</p></div>
                </div>
                {weeklyCount > me.weeklyLoad && <p className="text-xs text-amber-700 dark:text-amber-400">You have {weeklyCount - me.weeklyLoad} lecture(s) above your load this week.</p>}
                <div className="rounded-xl bg-muted/60 p-3 text-sm">
                  <p className="font-semibold flex items-center gap-1.5"><Clock3 className="h-4 w-4 text-primary" /> Days &amp; hours in college</p>
                  <p className="text-muted-foreground mt-0.5">{describeAvailability(me, collegeConfig.workingDays) || "All working days · whole day"}</p>
                  {me.type === "visiting" && (me.preferredFrom || me.preferredTo) && <p className="text-xs text-muted-foreground">Preferred: {me.preferredFrom || "start"}–{me.preferredTo || "end"}</p>}
                  <p className="text-xs text-muted-foreground mt-1">Need a change? Send a request to the HOD from the Leave tab.</p>
                </div>
              </section>

              <section className="bg-card p-5 space-y-3">
                <h2 className="font-bold flex items-center gap-2"><Download className="h-5 w-5 text-primary" /> My timetable</h2>
                <p className="text-sm text-muted-foreground">Add every lecture to your phone calendar (with a 10-minute reminder), or print it.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button onClick={() => { if (!exportLectures.length) return toast.info("No lectures yet"); void downloadIcs(exportLectures, me.name, collegeDisplayName(collegeConfig.collegeName)).then(() => toast.success("Open the calendar file to add your lectures")); }} className="gap-2"><CalendarPlus className="h-4 w-4" /> Add to phone calendar</Button>
                  <Button variant="outline" onClick={async () => {
                    const ok = await printWeek(collegeConfig.workingDays.map(day => ({ day, lectures: exportLectures.filter(l => l.entry.day === day) })), me.name, collegeDisplayName(collegeConfig.collegeName));
                    if (!ok) toast.error("Allow pop-ups to print");
                  }} className="gap-2"><Printer className="h-4 w-4" /> Print / PDF</Button>
                </div>
              </section>

              <section className="bg-card p-5">
                <h2 className="font-bold mb-3 flex items-center gap-2"><BookOpen className="h-5 w-5 text-primary" /> My subjects</h2>
                {mySubjects.length === 0 ? <p className="text-sm text-muted-foreground">No subjects assigned yet.</p> : (
                  <ul className="divide-y divide-border">
                    {mySubjects.map(sub => {
                      const n = new Set(myWeekly.filter(e => e.subjectId === sub.id).map(e => (e.groupKey ? `${e.groupKey}|${e.day}|${e.startTime}` : e.id))).size;
                      return (
                        <li key={sub.id} className="py-2.5 flex items-center gap-3 text-sm">
                          <div className="min-w-0 flex-1"><p className="font-medium">{sub.name}</p><p className="text-xs text-muted-foreground">{sub.code} · Sem {sub.semester} · Div {sub.division}{sub.type === "lab" ? " · Lab" : ""}</p></div>
                          <span className="text-xs text-muted-foreground tabular-nums">{n}/{sub.lectureCountPerWeek} a week</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="bg-card p-5">
                <h2 className="font-bold mb-3 flex items-center gap-2"><UserCheck className="h-5 w-5 text-primary" /> Substitute duties</h2>
                {upcomingDuties.length === 0 ? <p className="text-sm text-muted-foreground">No extra lectures assigned to you.</p> : (
                  <ul className="space-y-2">
                    {upcomingDuties.slice(0, 12).map(({ x, entry, forName }) => {
                      const d = details(entry!);
                      return (
                        <li key={x.id} className="rounded-xl border border-amber-300/60 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-sm">
                          <p className="font-semibold">{prettyDay(x.date)} · {formatTime(entry!.startTime)}–{formatTime(entry!.endTime)}</p>
                          <p className="text-xs text-muted-foreground">{d.subject?.name || "Lecture"} · Sem {d.semester?.number ?? "?"}-{d.division?.name ?? "?"} · Room {d.room?.roomNumber || "—"} · for {forName || "a colleague"}</p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="bg-card p-5 space-y-2 lg:col-span-2">
                <h2 className="font-bold mb-1">Account</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChangePasswordDialog trigger={(open) => (
                    <Button variant="outline" onClick={open} className="gap-2"><KeyRound className="h-4 w-4" /> Change password</Button>
                  )} />
                  <Button variant="outline" onClick={() => { setCurrentUser(null); authAPI.logout(); }} className="gap-2 text-red-600 border-red-200 dark:border-red-900"><LogOut className="h-4 w-4" /> Log out</Button>
                </div>
              </section>
            </div>
          )}
        </>
      )}

      <Button variant="outline" onClick={() => { setCurrentUser(null); authAPI.logout(); }} className="hidden lg:inline-flex"><LogOut className="mr-2 h-4 w-4" />Log out</Button>
    </div>
  );
};

export default FacultyPortal;
