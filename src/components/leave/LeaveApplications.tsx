import { useMemo, useState } from "react";
import { CheckCircle2, Inbox, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTimetableStore } from "@/store/timetableStore";
import { cn, formatTime } from "@/lib/utils";
import { groupLeave, leaveTypeLabel, prettyDay, prettyRange, requestTypeLabel, type LeaveApplication } from "@/lib/leave";
import type { Request } from "@/types";

const weekdayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString("en-US", { weekday: "long" });

/**
 * HOD inbox: teachers' leave applications and requests. Approving leave removes those lectures
 * (they then appear below for substitutes); the teacher is notified either way.
 */
const LeaveApplications = () => {
  const { faculty, subjects, semesters, timetableEntries, leaveEntries, requests, updateLeave, updateRequest, addNotification } = useTimetableStore();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [showDone, setShowDone] = useState(false);

  const apps = useMemo(() => groupLeave(leaveEntries.filter(l => l.status === "pending")), [leaveEntries]);
  const pendingReq = requests.filter(r => r.status === "pending" && r.type !== "leave");
  const decided = useMemo(() => [
    ...groupLeave(leaveEntries.filter(l => l.status !== "pending" && l.appliedAt)).map(a => ({ kind: "leave" as const, at: a.days[0].decidedAt || a.appliedAt || "", a })),
    ...requests.filter(r => r.status !== "pending" && r.type !== "leave").map(r => ({ kind: "req" as const, at: r.resolvedAt || r.createdAt, r })),
  ].sort((x, y) => (y.at || "").localeCompare(x.at || "")).slice(0, 10), [leaveEntries, requests]);

  const name = (id: string) => faculty.find(f => f.id === id)?.name || "A teacher";
  const lecturesOn = (fid: string, iso: string) => timetableEntries.filter(e => e.facultyId === fid && e.day === weekdayOf(iso)).length;
  const lectureLabel = (id?: string) => {
    const e = timetableEntries.find(x => x.id === id);
    if (!e) return "";
    const sem = semesters.find(s => s.id === e.semesterId);
    return `${e.day.slice(0, 3)} ${formatTime(e.startTime)} · ${subjects.find(s => s.id === e.subjectId)?.name || "Lecture"} · Sem ${sem?.number ?? "?"}-${sem?.divisions.find(d => d.id === e.divisionId)?.name ?? "?"}`;
  };

  const decideLeave = (app: LeaveApplication, status: "approved" | "rejected") => {
    const note = (notes[app.key] || "").trim();
    if (status === "rejected" && !note && !confirm("Reject without a note for the teacher?")) return;
    const decidedAt = new Date().toISOString();
    app.days.forEach(d => updateLeave(d.id, { status, decidedAt, hodNote: note || undefined }));
    const when = prettyRange(app.from, app.to);
    const lectures = app.days.reduce((n, d) => n + lecturesOn(app.facultyId, d.date), 0);
    addNotification({
      type: status === "approved" ? "leave_approved" : "request_rejected",
      title: status === "approved" ? `Leave approved · ${when}` : `Leave not approved · ${when}`,
      message: (status === "approved" ? "Your lectures on these days are removed; substitutes will be arranged." : "Please take your lectures as usual.") + (note ? ` HOD: ${note}` : ""),
      forRole: "faculty",
      forUserId: `faculty:${app.facultyId}`,
    });
    if (status === "approved" && lectures > 0) {
      addNotification({
        type: "lecture_changed",
        title: `Lecture update · ${when}`,
        message: `${name(app.facultyId)}'s lectures are cancelled (teacher on leave) unless a substitute is announced.`,
        forRole: "student",
      });
    }
    toast.success(status === "approved" ? `Approved. ${lectures} lecture(s) need a substitute — see below.` : "Rejected. The teacher has been told.");
  };

  const decideRequest = (r: Request, status: "approved" | "rejected") => {
    const note = (notes[r.id] || "").trim();
    updateRequest(r.id, { status, hodNote: note || undefined, resolvedAt: new Date().toISOString() });
    addNotification({
      type: status === "approved" ? "leave_approved" : "request_rejected",
      title: `${requestTypeLabel(r.type)} · ${status === "approved" ? "approved" : "not approved"}`,
      message: `${r.reason.slice(0, 120)}${note ? ` — HOD: ${note}` : ""}`,
      forRole: "faculty",
      forUserId: `faculty:${r.facultyId}`,
    });
    toast.success(status === "approved" ? "Approved — make the change in the timetable if needed" : "Rejected — the teacher has been told");
  };

  const total = apps.length + pendingReq.length;

  return (
    <section className="bg-card border border-border rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Inbox className="h-5 w-5 text-primary" />
          <h3 className="font-bold">Applications from teachers</h3>
          {total > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{total} waiting</span>}
        </div>
        {decided.length > 0 && <Button size="sm" variant="ghost" onClick={() => setShowDone(v => !v)}>{showDone ? "Hide history" : "Recent decisions"}</Button>}
      </div>

      {total === 0 && <p className="text-sm text-muted-foreground">Nothing waiting. Teachers apply for leave and send requests from their app.</p>}

      {apps.map(app => {
        const lectures = app.days.reduce((n, d) => n + lecturesOn(app.facultyId, d.date), 0);
        return (
          <div key={app.key} className="rounded-xl border border-amber-300/70 bg-amber-50/50 dark:bg-amber-950/15 p-4 space-y-3">
            <div>
              <p className="font-semibold">{name(app.facultyId)} · {leaveTypeLabel(app.leaveType)}</p>
              <p className="text-sm">{prettyRange(app.from, app.to)} · {app.days.length} day{app.days.length === 1 ? "" : "s"} · {lectures} lecture{lectures === 1 ? "" : "s"}</p>
              <p className="text-sm text-muted-foreground mt-1">"{app.reason}"</p>
              {app.days.length > 1 && <p className="text-xs text-muted-foreground mt-1">Days: {app.days.map(d => prettyDay(d.date)).join(", ")}</p>}
              {app.appliedAt && <p className="text-xs text-muted-foreground mt-1">Applied {new Date(app.appliedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>}
            </div>
            <Input placeholder="Note for the teacher (optional)" value={notes[app.key] || ""} onChange={e => setNotes(n => ({ ...n, [app.key]: e.target.value }))} />
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <Button variant="outline" className="gap-1.5 text-red-600" onClick={() => decideLeave(app, "rejected")}><XCircle className="h-4 w-4" /> Reject</Button>
              <Button className="gap-1.5" onClick={() => decideLeave(app, "approved")}><CheckCircle2 className="h-4 w-4" /> Approve</Button>
            </div>
          </div>
        );
      })}

      {pendingReq.map(r => (
        <div key={r.id} className="rounded-xl border border-border p-4 space-y-3">
          <div>
            <p className="font-semibold">{name(r.facultyId)} · {requestTypeLabel(r.type)}</p>
            {r.timetableEntryId && <p className="text-sm">{lectureLabel(r.timetableEntryId)}</p>}
            <p className="text-sm text-muted-foreground mt-1">"{r.reason}"</p>
            <p className="text-xs text-muted-foreground mt-1">From {prettyDay(r.date)}</p>
          </div>
          <Input placeholder="Reply to the teacher (optional)" value={notes[r.id] || ""} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <Button variant="outline" className="gap-1.5 text-red-600" onClick={() => decideRequest(r, "rejected")}><XCircle className="h-4 w-4" /> Reject</Button>
            <Button className="gap-1.5" onClick={() => decideRequest(r, "approved")}><CheckCircle2 className="h-4 w-4" /> Approve</Button>
          </div>
        </div>
      ))}

      {showDone && (
        <ul className="divide-y divide-border border-t border-border pt-1">
          {decided.map(d => {
            const status = d.kind === "leave" ? d.a.status : d.r.status;
            return (
              <li key={d.kind === "leave" ? d.a.key : d.r.id} className="py-2.5 flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{name(d.kind === "leave" ? d.a.facultyId : d.r.facultyId)}</span>{" "}
                  <span className="text-muted-foreground">· {d.kind === "leave" ? `${leaveTypeLabel(d.a.leaveType)} ${prettyRange(d.a.from, d.a.to)}` : requestTypeLabel(d.r.type)}</span>
                </span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", status === "approved" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300")}>
                  {status === "approved" ? "Approved" : "Rejected"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default LeaveApplications;
