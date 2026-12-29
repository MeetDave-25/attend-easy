import { useState } from "react";
import { useForm } from "react-hook-form";
import { BusyTime, Faculty } from "@/types";
import { describeBusy } from "@/lib/facultyAvailability";
import { useTimetableStore } from "@/store/timetableStore";
import { Button } from "@/components/ui/button";
import { Info } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DEPARTMENTS, DESIGNATIONS } from "@/lib/utils";
import { toast } from "sonner";
import { linkPendingTeachers } from "@/lib/linkTeachers";
import { Check, ChevronsUpDown, Plus, Trash2 } from "lucide-react";

interface FacultyFormProps {
  initialData?: Faculty;
  onSuccess: () => void;
  onCancel: () => void;
}

const FacultyForm = ({ initialData, onSuccess, onCancel }: FacultyFormProps) => {
  const { addFaculty, updateFaculty, subjects, timeSlots, collegeConfig, classrooms } = useTimetableStore();
  const collegeDays = collegeConfig.workingDays?.length ? collegeConfig.workingDays : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  
  const { register, handleSubmit, formState: { errors }, setValue, watch } = useForm<Faculty>({
    defaultValues: initialData || {
      name: "",
      email: "",
      department: "",
      designation: "",
      subjectIds: [],
      preferredSlots: [],
      unavailableSlots: [],
      weeklyLoad: 16,
      dailyLoad: 4,
      type: "permanent",
      status: "active",
      availableDays: [],
      timeIn: "",
      timeOut: "",
      preferredFrom: "",
      preferredTo: "",
    },
  });
  const availableDays = watch("availableDays") || [];
  const labRoomIds = (watch("labRoomIds") || []).filter(id => classrooms.some(r => r.id === id));
  const [busy, setBusy] = useState<BusyTime[]>(() => initialData?.busyTimes ? initialData.busyTimes.map(b => ({ ...b })) : []);
  const timeIn = watch("timeIn") || "";
  const timeOut = watch("timeOut") || "";
  const preferredFrom = watch("preferredFrom") || "";
  const preferredTo = watch("preferredTo") || "";
  /** Empty list = every working day; the chips show that as all selected. */
  const dayOn = (d: string) => availableDays.length === 0 || availableDays.includes(d);
  const toggleDay = (d: string) => {
    const current = availableDays.length === 0 ? [...collegeDays] : [...availableDays];
    const next = current.includes(d) ? current.filter(x => x !== d) : [...current, d];
    if (next.length === 0) { toast.error("A teacher needs at least one day"); return; }
    setValue("availableDays", next.length === collegeDays.length && collegeDays.every(x => next.includes(x)) ? [] : collegeDays.filter(x => next.includes(x)));
  };

  const department = watch("department");
  const designation = watch("designation");
  const status = watch("status");
  const facultyType = watch("type");
  const subjectIds = watch("subjectIds");

  const onSubmit = (data: Faculty) => {
    if (data.timeIn && data.timeOut && data.timeIn >= data.timeOut) return toast.error("Time out must be after time in");
    if (data.preferredFrom && data.preferredTo && data.preferredFrom >= data.preferredTo) return toast.error("Preferred hours: 'to' must be after 'from'");
    const badBusy = busy.find(b => !b.from || !b.to || b.from >= b.to);
    if (badBusy) return toast.error("Busy time: 'to' must be after 'from'");
    // Store empty strings as "no limit".
    data = {
      ...data,
      timeIn: data.timeIn || undefined, timeOut: data.timeOut || undefined,
      preferredFrom: data.preferredFrom || undefined,
      preferredTo: data.preferredTo || undefined,
      busyTimes: busy.length ? busy.map(b => ({ from: b.from, to: b.to, ...(b.days?.length ? { days: b.days } : {}), ...(b.note?.trim() ? { note: b.note.trim() } : {}) })) : undefined,
    };
    if (initialData) {
      updateFaculty(initialData.id, data);
      toast.success("Faculty updated successfully");
    } else {
      addFaculty(data);
      const linked = linkPendingTeachers();
      toast.success(linked ? `Faculty added · ${linked} subject(s) from the Excel import linked to them` : "Faculty added successfully");
    }
    onSuccess();
  };

  const toggleSubject = (subjectId: string) => {
    const current = [...subjectIds];
    const index = current.indexOf(subjectId);
    if (index === -1) {
      current.push(subjectId);
    } else {
      current.splice(index, 1);
    }
    setValue("subjectIds", current);
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="name">Full Name</Label>
          <Input 
            id="name" 
            {...register("name", { required: "Name is required" })} 
            placeholder="Dr. John Doe"
            className={errors.name ? "border-red-500" : ""}
          />
          {errors.name && <p className="text-xs text-red-500">{errors.name.message}</p>}
        </div>

        <div className="space-y-2">
          <Label htmlFor="alias">Alias / short name <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input id="alias" {...register("alias", { maxLength: 20 })} placeholder="e.g. JD" maxLength={20} />
          <p className="text-xs text-muted-foreground">Shown in timetable cells instead of the full name.</p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="email">Email Address</Label>
          <Input 
            id="email" 
            type="email" 
            {...register("email", { required: "Email is required" })} 
            placeholder="john.doe@college.edu"
            className={errors.email ? "border-red-500" : ""}
          />
          {errors.email && <p className="text-xs text-red-500">{errors.email.message}</p>}
        </div>

        <div className="space-y-2">
          <Label>Department</Label>
          <Select 
            value={department} 
            onValueChange={(val) => setValue("department", val)}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select department" />
            </SelectTrigger>
            <SelectContent>
              {DEPARTMENTS.map((dept) => (
                <SelectItem key={dept} value={dept}>{dept}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label>Designation</Label>
          <Select 
            value={designation} 
            onValueChange={(val) => setValue("designation", val)}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select designation" />
            </SelectTrigger>
            <SelectContent>
              {DESIGNATIONS.map((desig) => (
                <SelectItem key={desig} value={desig}>{desig}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label>Faculty Type</Label>
          <div className="grid grid-cols-2 gap-2">
            {(["permanent", "visiting"] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setValue("type", t)}
                className={`py-2.5 px-4 rounded-xl border text-sm font-medium transition-all capitalize ${
                  facultyType === t
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border hover:border-primary/40"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="flex items-start gap-1.5 p-2.5 rounded-lg bg-secondary/50 text-xs text-muted-foreground">
            <Info className="w-3 h-3 shrink-0 mt-0.5 text-primary" />
            {facultyType === "visiting"
              ? <span><strong className="text-foreground">Hard limit:</strong> Visiting faculty will never exceed their weekly limit. Extra lectures are skipped.</span>
              : <span><strong className="text-foreground">Soft limit:</strong> Permanent faculty prefer not to exceed their limit but can if needed.</span>
            }
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="weeklyLoad">{facultyType === "visiting" ? "Lectures they want per week (max)" : "Normal load (lectures per week)"}</Label>
          <Input 
            id="weeklyLoad" 
            type="number" 
            {...register("weeklyLoad", { required: true, min: 1, max: 60 })} 
          />
          <p className="text-xs text-muted-foreground">
            {facultyType === "visiting"
              ? "Visiting faculty never get more than this. Raise it when they ask for more lectures."
              : "Permanent faculty are given Auto subjects first, up to this load."}
          </p>
        </div>

        <div className="space-y-2">
          <Label>Status</Label>
          <Select 
            value={status} 
            onValueChange={(val: any) => setValue("status", val)}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="on-leave">On Leave</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Days & hours */}
      <div className="space-y-4 pt-4 border-t border-border">
        <div>
          <Label className="text-base">Days &amp; hours in college</Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            The generator only gives lectures on these days, between time in and time out. Leave the times empty for the whole college day.
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Days in college">
          {collegeDays.map(d => (
            <button key={d} type="button" onClick={() => toggleDay(d)} aria-pressed={dayOn(d)}
              className={`min-w-[52px] rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${dayOn(d) ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:bg-muted"}`}>
              {d.slice(0, 3)}
            </button>
          ))}
          {availableDays.length > 0 && (
            <button type="button" onClick={() => setValue("availableDays", [])} className="text-xs font-semibold text-primary underline-offset-2 hover:underline px-1">All days</button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 max-w-md">
          <div className="space-y-1.5">
            <Label htmlFor="timeIn">Time in</Label>
            <Input id="timeIn" type="time" {...register("timeIn")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="timeOut">Time out</Label>
            <Input id="timeOut" type="time" {...register("timeOut")} />
          </div>
        </div>
        {/* Busy times inside the day, e.g. available till 12:30, busy, back at 14:30 */}
        <div className="rounded-xl border border-border p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <Label>Busy times <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1" onClick={() => setBusy([...busy, { from: "12:30", to: "14:30" }])}>
              <Plus className="h-3.5 w-3.5" /> Add busy time
            </Button>
          </div>
          {busy.length === 0 && <p className="text-xs text-muted-foreground">E.g. busy 12:30–14:30 and back after that. No lectures are placed in busy times.</p>}
          {busy.map((b, i) => (
            <div key={i} className="rounded-lg bg-muted/40 p-2.5 space-y-2">
              <div className="flex items-end gap-2">
                <div className="space-y-1 flex-1"><span className="text-[11px] text-muted-foreground">From</span>
                  <Input type="time" value={b.from} onChange={e => setBusy(busy.map((x, k) => (k === i ? { ...x, from: e.target.value } : x)))} /></div>
                <div className="space-y-1 flex-1"><span className="text-[11px] text-muted-foreground">To</span>
                  <Input type="time" value={b.to} onChange={e => setBusy(busy.map((x, k) => (k === i ? { ...x, to: e.target.value } : x)))} /></div>
                <Button type="button" variant="ghost" size="icon" onClick={() => setBusy(busy.filter((_, k) => k !== i))} aria-label="Remove busy time"><Trash2 className="h-4 w-4 text-red-500" /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {collegeDays.map(d => {
                  const on = !b.days?.length || b.days.includes(d);
                  return (
                    <button key={d} type="button" aria-pressed={on}
                      onClick={() => {
                        const cur = b.days?.length ? b.days : [...collegeDays];
                        const next = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d];
                        if (next.length === 0) return;
                        setBusy(busy.map((x, k) => (k === i ? { ...x, days: next.length === collegeDays.length ? undefined : collegeDays.filter(y => next.includes(y)) } : x)));
                      }}
                      className={`rounded-lg border px-2 py-1 text-xs font-semibold ${on ? "bg-primary/10 border-primary/40 text-primary" : "border-border text-muted-foreground"}`}>
                      {d.slice(0, 3)}
                    </button>
                  );
                })}
                <Input value={b.note || ""} maxLength={40} placeholder="Reason (optional)" className="h-8 flex-1 min-w-[120px] text-xs"
                  onChange={e => setBusy(busy.map((x, k) => (k === i ? { ...x, note: e.target.value } : x)))} />
              </div>
            </div>
          ))}
        </div>

        {(
          <div className="rounded-xl border border-violet-200 dark:border-violet-900 bg-violet-50/60 dark:bg-violet-950/20 p-3 space-y-2">
            <Label>Preferred teaching hours <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <div className="grid grid-cols-2 gap-3 max-w-md">
              <div className="space-y-1.5"><Label htmlFor="preferredFrom" className="text-xs">From</Label><Input id="preferredFrom" type="time" {...register("preferredFrom")} /></div>
              <div className="space-y-1.5"><Label htmlFor="preferredTo" className="text-xs">To</Label><Input id="preferredTo" type="time" {...register("preferredTo")} /></div>
            </div>
            <p className="text-xs text-muted-foreground">Lectures are placed in these hours first; if that's not possible, anywhere between time in and time out.</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {availableDays.length === 0 ? "Every working day" : `${availableDays.length} day${availableDays.length === 1 ? "" : "s"} a week`}
          {timeIn || timeOut ? ` · ${timeIn || "college start"} to ${timeOut || "college end"}` : " · whole college day"}
          {busy.length ? ` · busy ${busy.map(describeBusy).join(", ")}` : ""}
          {preferredFrom || preferredTo ? ` · prefers ${preferredFrom || "start"}–${preferredTo || "end"}` : ""}
        </p>
      </div>

      <div className="space-y-2 pt-4 border-t border-border">
        <Label>Labs for practicals <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Labs for this teacher's practicals">
          {classrooms.map(r => {
            const at = labRoomIds.indexOf(r.id);
            return (
              <button key={r.id} type="button" aria-pressed={at >= 0}
                onClick={() => setValue("labRoomIds", at >= 0 ? labRoomIds.filter(id => id !== r.id) : [...labRoomIds, r.id])}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${at >= 0 ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}>
                {at >= 0 && labRoomIds.length > 1 ? `${at + 1}. ` : ""}{r.roomNumber}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">{labRoomIds.length ? "This teacher's practicals are only held here." : "Any free lab is used."}</p>
      </div>

      <div className="space-y-3 pt-4 border-t border-border">
        <Label>Subjects Can Teach</Label>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-60 overflow-y-auto p-2 bg-muted/30 rounded-xl border border-border">
          {subjects.length === 0 ? (
            <p className="text-sm text-muted-foreground p-4 col-span-full text-center">No subjects found. Please add subjects first.</p>
          ) : (
            subjects.map((subject) => {
              const isSelected = subjectIds.includes(subject.id);
              return (
                <div 
                  key={subject.id}
                  onClick={() => toggleSubject(subject.id)}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${isSelected ? 'bg-primary/10 border-primary/30' : 'bg-background hover:bg-muted border-border'}`}
                >
                  <div className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${isSelected ? 'bg-primary border-primary' : 'border-input'}`}>
                    {isSelected && <Check className="w-3 h-3 text-primary-foreground" />}
                  </div>
                  <div>
                    <p className="text-sm font-medium leading-none mb-1">{subject.name}</p>
                    <p className="text-xs text-muted-foreground">Sem {subject.semester} • Div {subject.division}</p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="gradient">
          {initialData ? "Update Faculty" : "Add Faculty"}
        </Button>
      </div>
    </form>
  );
};

export default FacultyForm;
