import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bell, CalendarDays, CalendarX2, Clock3, LogOut, MapPin, UserCheck, CalendarRange, XCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { notificationsForUser } from "@/lib/notifications";
import { authAPI } from "@/lib/api";
import { useTimetableStore } from "@/store/timetableStore";
import { BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import { cn, formatTime } from "@/lib/utils";
import { TimetableEntry } from "@/types";
import { dateOfWeekdayThisWeek, isoDate, leaveOn, lectureStateOn, weekdayOf } from "@/lib/dailyStatus";

const minutesFromTime = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

type Tab = "today" | "week" | "leave";
interface Lecture { entry: TimetableEntry; substituteFor?: string }

/** Faculty: today's classes, the full week, and applying for leave (lectures are removed automatically). */
const FacultyPortal = () => {
  const {
    currentUser, setCurrentUser, faculty, subjects, classrooms, semesters, timetableEntries, notifications,
    substitutions, collegeConfig, leaveEntries, addLeave, deleteLeave, addNotification,
  } = useTimetableStore();
  const [now, setNow] = useState(() => new Date());
  // Tab lives in the address (?tab=week) so the phone bottom bar can switch it.
  const [params, setParams] = useSearchParams();
  const tab: Tab = (["today", "week", "leave"] as const).includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : "today";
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

  // ---- Leave form ----
  const [from, setFrom] = useState(todayIso);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const myLeaves = useMemo(() => (me ? leaveEntries.filter(l => l.facultyId === me.id && /^\d{4}-/.test(l.date)) : [])
    .sort((a, b) => b.date.localeCompare(a.date)), [leaveEntries, me]);

  const applyLeave = () => {
    if (!me) return;
    const start = new Date(`${from}T00:00`);
    const end = new Date(`${(to || from)}T00:00`);
    if (Number.isNaN(start.getTime()) || end < start) return toast.error("Check the dates");
    const holidays = new Set((collegeConfig.holidays || []).map(h => h.date));
    const dates: string[] = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const iso = isoDate(d);
      if (!collegeConfig.workingDays.includes(weekdayOf(iso)) || holidays.has(iso)) continue;
      if (leaveOn(me.id, iso, leaveEntries)) continue;
      dates.push(iso);
    }
    if (dates.length === 0) return toast.info("No working days in that range (or leave already applied).");
    let lectures = 0;
    for (const iso of dates) {
      addLeave({ facultyId: me.id, date: iso, reason: reason.trim() || "Leave", status: "approved" });
      lectures += lecturesOn(iso).filter(l => !l.substituteFor).length;
    }
    const when = dates.length === 1 ? new Date(`${dates[0]}T00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : `${dates.length} days (${dates[0]} → ${dates[dates.length - 1]})`;
    addNotification({
      type: "system",
      title: `${me.name} on leave · ${when}`,
      message: lectures > 0
        ? `${lectures} lecture(s) were removed from the timetable and marked absent. Assign substitutes in Leave & Substitutes.`
        : `${reason.trim() || "Leave"} — no lectures affected.`,
      forRole: "hod",
    });
    if (lectures > 0) {
      addNotification({
        type: "lecture_changed",
        title: `Lecture update · ${when}`,
        message: `${me.name}'s lectures are cancelled (teacher on leave) unless a substitute is announced.`,
        forRole: "student",
      });
    }
    toast.success(`Leave applied for ${when}. ${lectures} lecture(s) removed — admin notified.`);
    setReason(""); setTo("");
  };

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
            <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
              <section className="bg-card p-5 space-y-4">
                <div className="flex items-center gap-2"><CalendarX2 className="h-5 w-5 text-primary" /><h2 className="font-bold">Apply for leave</h2></div>
                <p className="text-sm text-muted-foreground">Your lectures on these days are removed from the timetable automatically and you are marked absent. The admin is notified to arrange substitutes.</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5"><Label>From</Label><Input type="date" value={from} min={todayIso} onChange={e => setFrom(e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>To (optional)</Label><Input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
                </div>
                <div className="space-y-1.5"><Label>Reason</Label><Input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Medical, family function" /></div>
                {(() => { const n = lecturesOn(from).filter(l => !l.substituteFor).length; return from ? <p className="text-xs text-muted-foreground">{n} lecture(s) on {new Date(`${from}T00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}{to && to !== from ? " (plus the other days)" : ""} will be removed.</p> : null; })()}
                <Button onClick={applyLeave} className="w-full gap-2"><CalendarX2 className="h-4 w-4" /> Apply leave</Button>
              </section>
              <section className="bg-card p-5">
                <h2 className="font-bold mb-3">My leave</h2>
                {myLeaves.length === 0 ? <p className="text-sm text-muted-foreground">No leave applied.</p> : (
                  <ul className="divide-y divide-border">
                    {myLeaves.map(l => {
                      const future = l.date >= todayIso;
                      const n = lecturesOn(l.date).filter(x => !x.substituteFor).length;
                      const covered = lecturesOn(l.date).filter(x => !x.substituteFor && lectureStateOn(x.entry, l.date, ctx).state === "substitute").length;
                      return (
                        <li key={l.id} className="py-3 flex items-center gap-3">
                          <div className="flex-1">
                            <p className="font-medium text-sm">{new Date(`${l.date}T00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · <span className="text-[hsl(350_80%_44%)]">Absent</span></p>
                            <p className="text-xs text-muted-foreground">{l.reason} · {n} lecture(s){n ? ` · ${covered} covered by substitutes` : ""}</p>
                          </div>
                          {future && <Button size="sm" variant="ghost" onClick={() => { deleteLeave(l.id); toast.success("Leave cancelled — your lectures are back"); }}>Cancel</Button>}
                        </li>
                      );
                    })}
                  </ul>
                )}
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
