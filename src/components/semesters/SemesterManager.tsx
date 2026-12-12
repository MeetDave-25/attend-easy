import { useState } from "react";
import { useTimetableStore } from "@/store/timetableStore";
import { Semester, Division } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Plus, Edit2, Trash2, Users, DoorOpen, Info, GraduationCap } from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { yearOfSemester } from "@/lib/scheduler";

const NO_ROOM = "__none__";

const SemesterManager = () => {
  const { semesters, classrooms, addSemester, updateSemester, deleteSemester, addDivision, updateDivision, deleteDivision } = useTimetableStore();
  const [editingDivId, setEditingDivId] = useState<string | undefined>();
  const theoryRooms = classrooms.filter(r => r.roomType !== "lab");
  const roomName = (id?: string) => classrooms.find(r => r.id === id)?.roomNumber;

  // Divisions of active semesters that share the same home room (allowed, but worth knowing)
  const sharedHomeRooms = (() => {
    const map = new Map<string, string[]>();
    for (const sem of semesters.filter(s => s.isActive)) {
      for (const div of sem.divisions) {
        if (!div.homeClassroomId) continue;
        const list = map.get(div.homeClassroomId) || [];
        list.push(`Sem ${sem.number}-${div.name}`);
        map.set(div.homeClassroomId, list);
      }
    }
    return [...map.entries()].filter(([, list]) => list.length > 1);
  })();
  const [isSemFormOpen, setIsSemFormOpen] = useState(false);
  const [isDivFormOpen, setIsDivFormOpen] = useState(false);
  const [editingSem, setEditingSem] = useState<Semester | undefined>();
  const [activeSemId, setActiveSemId] = useState<string>("");
  
  const [semData, setSemData] = useState<Partial<Semester>>({ number: 1, year: new Date().getFullYear(), isActive: true, divisions: [] });
  const [divData, setDivData] = useState<Partial<Division>>({ name: "A", studentCount: 60, subjectIds: [] });

  const openSemForm = (sem?: Semester) => {
    if (sem) {
      setEditingSem(sem);
      setSemData(sem);
    } else {
      setEditingSem(undefined);
      const maxNum = semesters.length > 0 ? Math.max(...semesters.map(s => s.number)) : 0;
      setSemData({ number: maxNum + 1, year: new Date().getFullYear(), isActive: true, divisions: [] });
    }
    setIsSemFormOpen(true);
  };

  const handleSemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingSem) {
      updateSemester(editingSem.id, semData as Semester);
      toast.success("Semester updated");
    } else {
      addSemester(semData as Omit<Semester, 'id'>);
      toast.success("Semester added");
    }
    setIsSemFormOpen(false);
  };

  const openDivForm = (semId: string, div?: Division) => {
    setActiveSemId(semId);
    setEditingDivId(div?.id);
    setDivData(div ? { ...div } : { name: "A", studentCount: 60, subjectIds: [] });
    setIsDivFormOpen(true);
  };

  const handleDivSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingDivId) {
      updateDivision(activeSemId, editingDivId, divData);
      toast.success("Division updated");
    } else {
      addDivision(activeSemId, divData as Omit<Division, 'id' | 'semesterId'>);
      toast.success("Division added");
    }
    setIsDivFormOpen(false);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="section-title">Semesters & Divisions</h2>
          <p className="section-subtitle">Manage academic terms and student cohorts.</p>
        </div>
        <Button onClick={() => openSemForm()} variant="gradient" className="gap-2">
          <Plus className="w-4 h-4" /> Add Semester
        </Button>
      </div>

      <div className="rounded-xl border border-primary/15 bg-primary/5 p-4 text-sm text-muted-foreground flex gap-3">
        <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div>
          Give every division a <strong className="text-foreground">home classroom</strong>. All its theory lectures happen there
          (room size is not checked); lab subjects go to a lab. Only <strong className="text-foreground">Active</strong> semesters are
          scheduled, and the generator makes sure no faculty, room or division is double-booked across years.
          {sharedHomeRooms.length > 0 && (
            <p className="mt-2 text-amber-700 dark:text-amber-400">
              Shared home rooms: {sharedHomeRooms.map(([id, list]) => `Room ${roomName(id)} (${list.join(", ")})`).join(" · ")}.
              That works, but these divisions can never have lectures at the same time.
            </p>
          )}
        </div>
      </div>

      {semesters.length === 0 && (
        <EmptyState
          icon={GraduationCap}
          title="Add your years and semesters"
          description="Add the semesters running now (e.g. Sem 1, 3, 5, 7 for Years 1–4), then add divisions like A and B to each and pick their home classroom."
          addLabel="Add first semester"
          onAdd={() => openSemForm()}
          importMode="semesters"
        />
      )}

      <div className="space-y-6">
        {semesters.sort((a, b) => a.number - b.number).map((sem) => (
          <div key={sem.id} className="glass-card rounded-2xl overflow-hidden">
            <div className="bg-secondary/30 p-4 border-b border-border flex flex-wrap gap-3 justify-between items-center">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                <h3 className="text-lg font-bold">Year {yearOfSemester(sem.number)} · Semester {sem.number}</h3>
                <Badge variant={sem.isActive ? "success" : "secondary"}>{sem.isActive ? "Active" : "Inactive"}</Badge>
                <span className="text-sm text-muted-foreground hidden sm:inline">Academic Year: {sem.year}</span>
              </div>
              <div className="flex gap-2 shrink-0">
                <Button variant="outline" size="sm" onClick={() => openDivForm(sem.id)} className="gap-1 h-8">
                  <Plus className="w-3 h-3" /> Add Division
                </Button>
                <Button variant="ghost" size="icon" onClick={() => openSemForm(sem)} className="h-8 w-8 text-blue-500"><Edit2 className="w-4 h-4" /></Button>
                <Button variant="ghost" size="icon" onClick={() => deleteSemester(sem.id)} className="h-8 w-8 text-red-500"><Trash2 className="w-4 h-4" /></Button>
              </div>
            </div>
            
            <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              {sem.divisions.map((div) => (
                <div key={div.id} className="border border-border rounded-xl p-4 flex justify-between items-center hover:border-primary/50 transition-colors">
                  <div>
                    <h4 className="font-bold text-lg mb-1">Division {div.name}</h4>
                    <div className="flex items-center gap-1 text-sm text-muted-foreground">
                      <Users className="w-4 h-4" />
                      <span>{div.studentCount} students</span>
                    </div>
                    <div className="flex items-center gap-1 text-sm mt-1">
                      <DoorOpen className="w-4 h-4 text-muted-foreground" />
                      {div.homeClassroomId && roomName(div.homeClassroomId)
                        ? <span>Room {roomName(div.homeClassroomId)}</span>
                        : <span className="text-amber-600">No home classroom</span>}
                    </div>
                    {div.maxLecturesPerDay ? (
                      <p className="text-xs text-muted-foreground mt-1">Max {div.maxLecturesPerDay} lectures/day</p>
                    ) : null}
                    {div.batches && div.batches.length > 0 ? (
                      <p className="text-xs text-muted-foreground mt-1">Batches: {div.batches.join(", ")}</p>
                    ) : null}
                    {div.startTime || div.endTime ? (
                      <p className="text-xs text-muted-foreground mt-1">Hours: {div.startTime || "start"}–{div.endTime || "end"}</p>
                    ) : null}
                  </div>
                  <div className="flex">
                    <Button variant="ghost" size="icon" onClick={() => openDivForm(sem.id, div)} className="text-blue-500">
                      <Edit2 className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => deleteDivision(sem.id, div.id)} className="text-red-500 hover:text-red-600 hover:bg-red-50">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
              {sem.divisions.length === 0 && (
                <p className="col-span-full text-center text-sm text-muted-foreground py-4">No divisions added yet.</p>
              )}
            </div>
          </div>
        ))}
      </div>

      <Dialog open={isSemFormOpen} onOpenChange={setIsSemFormOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingSem ? 'Edit Semester' : 'Add Semester'}</DialogTitle></DialogHeader>
          <form onSubmit={handleSemSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Semester Number</Label>
                <Input type="number" value={semData.number} onChange={e => setSemData({...semData, number: parseInt(e.target.value)})} />
              </div>
              <div className="space-y-2">
                <Label>Academic Year</Label>
                <Input type="number" value={semData.year} onChange={e => setSemData({...semData, year: parseInt(e.target.value)})} />
              </div>
              <div className="flex items-center justify-between col-span-2 border p-3 rounded-xl mt-2">
                <div>
                  <Label className="text-base">Active Status</Label>
                  <p className="text-sm text-muted-foreground">Is this semester currently running?</p>
                </div>
                <Switch checked={semData.isActive} onCheckedChange={c => setSemData({...semData, isActive: c})} />
              </div>
            </div>
            <DialogFooter className="mt-6">
              <Button type="button" variant="outline" onClick={() => setIsSemFormOpen(false)}>Cancel</Button>
              <Button type="submit" variant="gradient">Save Semester</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={isDivFormOpen} onOpenChange={setIsDivFormOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingDivId ? "Edit Division" : "Add Division"}</DialogTitle></DialogHeader>
          <form onSubmit={handleDivSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label>Division Name (e.g., A, B, C)</Label>
              <Input value={divData.name} onChange={e => setDivData({...divData, name: e.target.value.toUpperCase()})} />
            </div>
            <div className="space-y-2">
              <Label>Number of Students</Label>
              <Input type="number" value={divData.studentCount} onChange={e => setDivData({...divData, studentCount: parseInt(e.target.value)})} />
            </div>
            <div className="space-y-2">
              <Label>Home Classroom</Label>
              <Select
                value={divData.homeClassroomId || NO_ROOM}
                onValueChange={v => setDivData({ ...divData, homeClassroomId: v === NO_ROOM ? undefined : v })}
              >
                <SelectTrigger><SelectValue placeholder="Select classroom" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ROOM}>Not set (any free classroom)</SelectItem>
                  {theoryRooms.map(r => (
                    <SelectItem key={r.id} value={r.id}>Room {r.roomNumber}{r.block ? ` · ${r.block}` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Theory lectures of this division are always held here.</p>
            </div>
            <div className="space-y-2">
              <Label>Practical batches (optional)</Label>
              <Input
                placeholder="e.g. B1, B2, B3 — leave empty if the whole division does practicals together"
                value={(divData.batches || []).join(", ")}
                onChange={e => setDivData({ ...divData, batches: e.target.value.split(",").map(b => b.trim()).filter(Boolean) })}
              />
              <p className="text-xs text-muted-foreground">
                With batches, each practical is scheduled once per batch, and different batches can be in different labs at the same time.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Division starts (optional)</Label>
                <Input type="time" value={divData.startTime || ""} onChange={e => setDivData({ ...divData, startTime: e.target.value || undefined })} />
              </div>
              <div className="space-y-2">
                <Label>Division ends (optional)</Label>
                <Input type="time" value={divData.endTime || ""} onChange={e => setDivData({ ...divData, endTime: e.target.value || undefined })} />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground -mt-1">
                Use when this division has its own timing (e.g. Year 1: 09:00–13:00). Empty = the whole college day.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Max lectures per day (optional)</Label>
              <Input
                type="number"
                min={1}
                placeholder="No limit — spread evenly automatically"
                value={divData.maxLecturesPerDay ?? ""}
                onChange={e => setDivData({ ...divData, maxLecturesPerDay: e.target.value ? Math.max(1, parseInt(e.target.value)) : undefined })}
              />
              <p className="text-xs text-muted-foreground">
                Leave empty and the generator spreads this division's lectures evenly (e.g. 18/week over 6 days = 3 a day).
                Set a number only if this division must never have more lectures in one day.
              </p>
            </div>
            <DialogFooter className="mt-6">
              <Button type="button" variant="outline" onClick={() => setIsDivFormOpen(false)}>Cancel</Button>
              <Button type="submit" variant="gradient">{editingDivId ? "Save Division" : "Add Division"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SemesterManager;
