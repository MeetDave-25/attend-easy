import { useState } from "react";
import { useTimetableStore } from "@/store/timetableStore";
import { Subject } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Plus, Edit2, Trash2, Filter, BookOpen } from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { nameWithAlias, shortName } from "@/lib/shortName";
import { subjectTeachers } from "@/lib/subjectTeachers";
import { describeLine, planFacultyLoad } from "@/lib/facultyLoad";
import TeachersEditor from "./TeachersEditor";
import DivisionCoverageAlert from "@/components/shared/DivisionCoverageAlert";

/** "Prof. A (2) + Prof. B (2)" for shared subjects, the teacher's name otherwise. */
const teacherLabel = (subject: Subject, faculty: { id: string; name: string; alias?: string }[]) => {
  const shares = subjectTeachers(subject);
  if (shares.length <= 1) return shares[0] ? nameWithAlias(faculty.find(f => f.id === shares[0].facultyId)) || "Unknown teacher" : "";
  return shares.map(sh => `${shortName(faculty.find(f => f.id === sh.facultyId), "?")} (${sh.lectures}${sh.note ? `, ${sh.note}` : ""})`).join(" + ");
};

const SubjectManager = () => {
  const { subjects, addSubject, updateSubject, deleteSubject, faculty, semesters, classrooms } = useTimetableStore();
  const [searchTerm, setSearchTerm] = useState("");
  const [yearFilter, setYearFilter] = useState("all");
  const [semesterFilter, setSemesterFilter] = useState("all");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | undefined>();
  const [formData, setFormData] = useState<Partial<Subject>>({
    name: "", code: "", year: 1, semester: 1, division: "A", lectureCountPerWeek: 4, labRequired: false, theoryHours: 4, labHours: 0, credits: 4, type: 'theory'
  });

  const getSubjectYear = (subject: Subject) => subject.year || Math.ceil(subject.semester / 2);
  const yearOptions = Array.from(new Set(subjects.map(getSubjectYear))).sort((a, b) => a - b);
  const semesterOptions = Array.from(new Set(
    subjects
      .filter((subject) => yearFilter === "all" || String(getSubjectYear(subject)) === yearFilter)
      .map((subject) => subject.semester)
  )).sort((a, b) => a - b);

  const filteredSubjects = subjects.filter(
    (s) => {
      const matchesSearch = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || s.code.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesYear = yearFilter === "all" || String(getSubjectYear(s)) === yearFilter;
      const matchesSemester = semesterFilter === "all" || String(s.semester) === semesterFilter;
      return matchesSearch && matchesYear && matchesSemester;
    }
  );

  const openForm = (subject?: Subject) => {
    if (subject) {
      setEditingSubject(subject);
      // Teachers list for the form: shared shares, or the single teacher with all lectures, or [] (Auto).
      setFormData({ ...subject, year: subject.year || Math.ceil(subject.semester / 2), teachers: subjectTeachers(subject) });
      setLecturesFollowCredits(Number(subject.lectureCountPerWeek) === Number(subject.credits));
    } else {
      setEditingSubject(undefined);
      setFormData({ name: "", code: "", year: 1, semester: 1, division: "A", lectureCountPerWeek: 4, labRequired: false, theoryHours: 4, labHours: 0, credits: 4, type: 'theory', teachers: [] });
      setLecturesFollowCredits(true);
    }
    setIsFormOpen(true);
  };

  /** Lectures per week follow the credits until the user sets a different number. */
  const [lecturesFollowCredits, setLecturesFollowCredits] = useState(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.code) {
      toast.error("Name and Code are required");
      return;
    }
    // Teachers: none = Auto, one = takes all lectures, two or more = shared (shares must add up).
    const rows = (formData.teachers || []).filter(t => t.facultyId);
    if (new Set(rows.map(t => t.facultyId)).size !== rows.length) { toast.error("The same teacher is listed twice"); return; }
    const total = Number(formData.lectureCountPerWeek) || 0;
    if (rows.length > 1) {
      if (rows.some(t => !(Number(t.lectures) > 0))) { toast.error("Give every teacher at least 1 lecture a week"); return; }
      const sum = rows.reduce((n, t) => n + Number(t.lectures), 0);
      if (sum !== total) { toast.error(`The teachers' lectures add up to ${sum}, but the subject has ${total} a week`); return; }
    }
    formData.teachers = rows.length > 1 ? rows.map(t => ({ facultyId: t.facultyId, lectures: Number(t.lectures), note: t.note?.trim() || undefined })) : undefined;
    formData.facultyId = rows[0]?.facultyId;
    if (rows.length) formData.teacherName = undefined;
    
    if (editingSubject) {
      updateSubject(editingSubject.id, formData as Subject);
      toast.success("Subject updated successfully");
    } else {
      addSubject(formData as Omit<Subject, 'id'>);
      toast.success("Subject added successfully");
    }
    setIsFormOpen(false);
  };

  const handleDelete = (id: string) => {
    if (confirm("Delete this subject? This might affect the timetable.")) {
      deleteSubject(id);
      toast.success("Subject deleted");
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="section-title">Subjects</h2>
          <p className="section-subtitle">Manage curriculum and workload requirements.</p>
        </div>
        <Button onClick={() => openForm()} variant="gradient" className="gap-2">
          <Plus className="w-4 h-4" /> Add Subject
        </Button>
      </div>

      <DivisionCoverageAlert />
      {(() => {
        const blocks = subjects.filter(s => (s.blockSize || 1) > 1);
        if (blocks.length === 0) return null;
        return (
          <div className="rounded-2xl border border-border bg-card p-4 text-sm flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1">
              <strong>{blocks.length} subject{blocks.length === 1 ? " is" : "s are"} set to {blocks.length === 1 ? "a double period" : "double periods"}</strong>
              <span className="block text-xs text-muted-foreground">
                {blocks.slice(0, 4).map(s => s.alias || s.name).join(", ")}{blocks.length > 4 ? "…" : ""} — each session takes 2 periods back-to-back, so the timetable shows the subject twice in a row.
                If they should be separate lectures on different days, make them single periods.
              </span>
            </span>
            <Button size="sm" variant="outline" onClick={() => {
              blocks.forEach(s => updateSubject(s.id, { blockSize: 1 }));
              toast.success(`${blocks.length} subject(s) are now single lectures, spread over the week. Generate again to apply.`);
            }}>Make all single periods</Button>
          </div>
        );
      })()}

      <div className="glass-card p-4 rounded-2xl flex flex-col lg:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Search subjects..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9" />
        </div>
        <div className="flex flex-col sm:flex-row gap-3 lg:w-auto">
          <Select value={yearFilter} onValueChange={(value) => { setYearFilter(value); setSemesterFilter("all"); }}>
            <SelectTrigger className="w-full sm:w-[170px]">
              <SelectValue placeholder="Filter by year" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Years</SelectItem>
              {yearOptions.map((year) => <SelectItem key={year} value={String(year)}>Year {year}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={semesterFilter} onValueChange={setSemesterFilter}>
            <SelectTrigger className="w-full sm:w-[180px]">
              <SelectValue placeholder="Filter by semester" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Semesters</SelectItem>
              {semesterOptions.map((semester) => <SelectItem key={semester} value={String(semester)}>Semester {semester}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {subjects.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="Add your subjects"
          description="For each subject, set its semester, division (or All), lectures per week, whether it needs a lab, and the faculty who teaches it."
          addLabel="Add first subject"
          onAdd={() => openForm()}
          importMode="subjects"
          tip="Add subjects before faculty. Leave the teacher on Auto (or write the name in Excel) — it links when the teacher is added."
        />
      ) : (
      <>
      {/* Phones: one card per subject */}
      <ul className="md:hidden space-y-2.5">
        {filteredSubjects.map((subject) => {
          const assignedFaculty = faculty.find(f => f.id === subject.facultyId);
          return (
            <li key={subject.id} className="bg-card border border-border rounded-2xl p-3.5">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-snug">{subject.name}</p>
                  <p className="text-xs text-muted-foreground font-mono">{subject.code}{subject.alias?.trim() ? <span className="ml-2 font-sans font-bold text-primary">{subject.alias.trim()}</span> : null}</p>
                </div>
                <Badge variant={subject.type === 'lab' ? 'lab' : 'theory'}>{subject.type}</Badge>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>Year {getSubjectYear(subject)}</span>
                <span>Sem {subject.semester} · Div {subject.division}</span>
                <span>{subject.lectureCountPerWeek}/week{(subject.blockSize || 1) > 1 ? ` · ${subject.blockSize}-period blocks` : ""}</span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                <span className="text-sm truncate">{assignedFaculty ? teacherLabel(subject, faculty) : subject.teacherName ? <span className="text-amber-700 dark:text-amber-400">{subject.teacherName} (not added yet)</span> : <span className="text-muted-foreground italic">Auto teacher</span>}</span>
                <span className="flex shrink-0">
                  <Button variant="ghost" size="icon" onClick={() => openForm(subject)} aria-label={`Edit ${subject.name}`}><Edit2 className="w-4 h-4 text-blue-500" /></Button>
                  <Button variant="ghost" size="icon" onClick={() => handleDelete(subject.id)} aria-label={`Delete ${subject.name}`}><Trash2 className="w-4 h-4 text-red-500" /></Button>
                </span>
              </div>
            </li>
          );
        })}
        {filteredSubjects.length === 0 && <li className="text-center py-8 text-sm text-muted-foreground">No subjects found</li>}
      </ul>

      <div className="hidden md:block bg-card border rounded-2xl overflow-hidden shadow-sm">
        <table className="data-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Year</th>
              <th>Sem / Div</th>
              <th>Type</th>
              <th>Lectures/Wk</th>
              <th>Assigned Faculty</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredSubjects.map((subject) => {
              const assignedFaculty = faculty.find(f => f.id === subject.facultyId);
              return (
                <tr key={subject.id}>
                  <td className="font-mono text-sm">{subject.code}</td>
                  <td className="font-medium">{subject.name}{subject.alias?.trim() && <span className="ml-2 rounded-md bg-accent px-1.5 py-0.5 text-xs font-bold text-primary">{subject.alias.trim()}</span>}</td>
                  <td>Year {getSubjectYear(subject)}</td>
                  <td>Sem {subject.semester} - Div {subject.division}</td>
                  <td>
                    <Badge variant={subject.type === 'lab' ? 'lab' : 'theory'}>
                      {subject.type}
                    </Badge>
                  </td>
                  <td>{subject.lectureCountPerWeek}</td>
                  <td>{assignedFaculty ? teacherLabel(subject, faculty) : subject.teacherName ? <span className="text-amber-700 dark:text-amber-400">{subject.teacherName} (not added yet)</span> : <span className="text-muted-foreground italic">Auto</span>}</td>
                  <td className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => openForm(subject)}><Edit2 className="w-4 h-4 text-blue-500" /></Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(subject.id)}><Trash2 className="w-4 h-4 text-red-500" /></Button>
                  </td>
                </tr>
              )
            })}
            {filteredSubjects.length === 0 && (
               <tr><td colSpan={8} className="text-center py-8 text-muted-foreground">No subjects found</td></tr>
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editingSubject ? 'Edit Subject' : 'Add Subject'}</DialogTitle></DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2 col-span-2">
                <Label>Subject Name</Label>
                <Input value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />
              </div>
              <div className="space-y-2">
                <Label>Subject Code</Label>
                <Input value={formData.code} onChange={e => setFormData({...formData, code: e.target.value})} />
              </div>
              <div className="space-y-2">
                <Label>Alias / short name <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input value={formData.alias || ""} maxLength={20} placeholder="e.g. DBMS" onChange={e => setFormData({...formData, alias: e.target.value})} />
              </div>
              <div className="space-y-2">
                <Label>Type</Label>
                <Select value={formData.type} onValueChange={v => setFormData({...formData, type: v as any, labRequired: v === 'lab'})}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="theory">Theory</SelectItem>
                    <SelectItem value="lab">Lab / Practical</SelectItem>
                    <SelectItem value="seminar">Seminar</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Semester</Label>
                <Input type="number" value={formData.semester} onChange={e => setFormData({...formData, semester: parseInt(e.target.value)})} />
              </div>
              <div className="space-y-2">
                <Label>Year</Label>
                <Input type="number" min="1" value={formData.year} onChange={e => setFormData({...formData, year: parseInt(e.target.value)})} />
              </div>
              <div className="space-y-2">
                <Label>Division</Label>
                {(() => {
                  const sem = semesters.find(x => Number(x.number) === Number(formData.semester));
                  const names = sem?.divisions.map(d => d.name) || [];
                  if (names.length === 0) return <Input value={formData.division} onChange={e => setFormData({...formData, division: e.target.value})} placeholder="A, B or All" />;
                  const raw = String(formData.division || "All").trim();
                  const all = raw.toUpperCase() === "ALL" || !raw;
                  const picked = all ? names : raw.split(/[,/&]+/).map(x => x.trim()).filter(Boolean);
                  const setPicked = (list: string[]) => setFormData({ ...formData, division: list.length === 0 || names.every(n => list.includes(n)) ? "All" : names.filter(n => list.includes(n)).join(",") });
                  return (
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Divisions">
                      {names.length > 1 && (
                        <button type="button" onClick={() => setPicked(names)} aria-pressed={all}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${all ? "bg-primary text-primary-foreground border-primary" : "border-border"}`}>All</button>
                      )}
                      {names.map(n => {
                        const on = picked.includes(n);
                        return (
                          <button key={n} type="button" aria-pressed={on}
                            onClick={() => { const next = on ? picked.filter(x => x !== n) : [...picked, n]; if (next.length) setPicked(next); }}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${on && !all ? "bg-primary text-primary-foreground border-primary" : on ? "bg-primary/10 border-primary/40 text-primary" : "border-border text-muted-foreground"}`}>
                            Div {n}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
              <div className="space-y-2">
                <Label>Credits</Label>
                <Input type="number" min={0} max={20} value={formData.credits ?? ""} onChange={e => {
                  const credits = Math.max(0, parseInt(e.target.value) || 0);
                  // Lectures follow credits (4 credits = 4 lectures a week) unless set differently.
                  setFormData({ ...formData, credits, ...(lecturesFollowCredits ? { lectureCountPerWeek: credits } : {}) });
                }} />
              </div>
              <div className="space-y-2">
                <Label>Lectures per week</Label>
                <Input type="number" min={0} max={30} value={formData.lectureCountPerWeek ?? ""} onChange={e => {
                  const n = Math.max(0, parseInt(e.target.value) || 0);
                  setLecturesFollowCredits(n === Number(formData.credits));
                  setFormData({ ...formData, lectureCountPerWeek: n });
                }} />
              </div>
              <div className="col-span-2 -mt-1 rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                {lecturesFollowCredits
                  ? <>Lectures per week = credits ({formData.credits || 0}). Change it only if this subject is different.</>
                  : <>Set differently from credits. <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => { setLecturesFollowCredits(true); setFormData({ ...formData, lectureCountPerWeek: Number(formData.credits) || 0 }); }}>Use credits ({formData.credits || 0})</button></>}
                {(() => {
                  const preview = planFacultyLoad([{ ...(formData as Subject), id: "preview", facultyId: "preview", teachers: undefined }], semesters).get("preview");
                  if (!preview) return <span className="block mt-0.5">No division of Sem {formData.semester} matches “{formData.division}” yet.</span>;
                  return <span className="block mt-0.5 text-foreground">Teacher load: <strong>{preview.total} lectures a week</strong>{preview.lines.length ? ` (${preview.lines.map(describeLine).join("; ")})` : ""}.</span>;
                })()}
              </div>
              <div className="space-y-2">
                <Label>Session length</Label>
                <Select value={String(formData.blockSize || 1)} onValueChange={v => setFormData({ ...formData, blockSize: Number(v) })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Single period — separate lectures on different days</SelectItem>
                    <SelectItem value="2">Double period — 2 periods together (lab block)</SelectItem>
                    <SelectItem value="3">Triple period — 3 periods together</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {(formData.blockSize || 1) > 1
                    ? `${formData.lectureCountPerWeek || 0} lectures = ${Math.ceil((Number(formData.lectureCountPerWeek) || 0) / (formData.blockSize || 1))} sessions of ${formData.blockSize} periods in a row.`
                    : "Each lecture is placed on its own; never two of this subject back-to-back."}
                </p>
              </div>
              <div className="space-y-2 col-span-2 flex flex-col gap-2">
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <input type="checkbox" className="mt-1 accent-primary" checked={formData.batchWise !== false}
                    onChange={e => setFormData({ ...formData, batchWise: e.target.checked })} />
                  <span>
                    <span className="font-medium">Practical per batch</span>
                    <span className="block text-xs text-muted-foreground">For practicals in divisions that have batches (B1, B2…): each batch gets its own session.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <input type="checkbox" className="mt-1 accent-primary" checked={!!formData.combined}
                    onChange={e => setFormData({ ...formData, combined: e.target.checked })} />
                  <span>
                    <span className="font-medium">Combined lecture</span>
                    <span className="block text-xs text-muted-foreground">All divisions of this subject sit together (e.g. Div A + B in a seminar hall), one teacher, same time.</span>
                  </span>
                </label>
              </div>
              <div className="space-y-2 col-span-2 pt-2 border-t border-border">
                <Label>Rooms <span className="font-normal text-muted-foreground">(optional, tap in order: first choice first)</span></Label>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rooms for this subject">
                  {classrooms.map(r => {
                    const picked = (formData.roomIds || []).filter(id => classrooms.some(c => c.id === id));
                    const at = picked.indexOf(r.id);
                    return (
                      <button key={r.id} type="button" aria-pressed={at >= 0}
                        onClick={() => setFormData({ ...formData, roomIds: at >= 0 ? picked.filter(id => id !== r.id) : [...picked, r.id] })}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${at >= 0 ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}>
                        {at >= 0 ? `${at + 1}. ` : ""}{r.roomNumber}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {formData.roomIds?.length ? "Only these rooms are used; the first one whenever it is free." : "Automatic: the class's home room, or any lab for practicals."}
                </p>
              </div>
              <div className="space-y-2 col-span-2 pt-2 border-t border-border">
                <TeachersEditor
                  rows={formData.teachers || []}
                  total={Number(formData.lectureCountPerWeek) || 0}
                  onChange={rows => setFormData({ ...formData, teachers: rows })}
                />
              </div>
            </div>
            <DialogFooter className="mt-6">
              <Button type="button" variant="outline" onClick={() => setIsFormOpen(false)}>Cancel</Button>
              <Button type="submit" variant="gradient">Save Subject</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SubjectManager;
