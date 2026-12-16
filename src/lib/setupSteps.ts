import {
  Settings, Clock, Building2, GraduationCap, Users, BookOpen, type LucideIcon,
} from 'lucide-react';
import { useTimetableStore } from '@/store/timetableStore';
import type { ImportMode } from '@/store/uiStore';

export interface SetupStep {
  id: string;            // route under /app
  label: string;         // menu label
  title: string;         // action title, e.g. "Add classrooms"
  hint: string;          // one-line explanation
  icon: LucideIcon;
  count: number;
  countLabel: string;
  done: boolean;
  importMode?: ImportMode;
}

/** The college setup, in the order it should be done. Shared by sidebar and dashboard. */
export const useSetupSteps = () => {
  const { collegeConfig, timeSlots, classrooms, semesters, faculty, subjects } = useTimetableStore();
  const lectureSlots = timeSlots.filter(s => s.slotType === 'lecture' || s.slotType === 'lab').length;
  const divisions = semesters.reduce((n, s) => n + s.divisions.length, 0);

  const steps: SetupStep[] = [
    {
      id: 'settings', label: 'College Settings', title: 'Set college timings',
      hint: 'College name, working days, start/end time and lunch break.',
      icon: Settings, count: collegeConfig.isConfigured ? 1 : 0, countLabel: collegeConfig.isConfigured ? 'Done' : 'To do',
      done: collegeConfig.isConfigured,
    },
    {
      id: 'timeslots', label: 'Lecture Slots', title: 'Create lecture slots',
      hint: 'The periods of each day. Can be generated from your college timings.',
      icon: Clock, count: lectureSlots, countLabel: `${lectureSlots} slots`, done: lectureSlots > 0,
    },
    {
      id: 'classrooms', label: 'Classrooms & Labs', title: 'Add classrooms and labs',
      hint: 'Every room and lab of your department.',
      icon: Building2, count: classrooms.length, countLabel: `${classrooms.length} rooms`, done: classrooms.length > 0,
      importMode: 'classrooms',
    },
    {
      id: 'semesters', label: 'Years & Divisions', title: 'Add years, semesters and divisions',
      hint: 'E.g. Year 2 → Sem 3 → Div A and B, each with its home classroom.',
      icon: GraduationCap, count: divisions, countLabel: `${divisions} divisions`, done: divisions > 0,
      importMode: 'semesters',
    },
    {
      id: 'subjects', label: 'Subjects', title: 'Add subjects',
      hint: 'Subjects per semester and lectures per week. The teacher can be picked later.',
      icon: BookOpen, count: subjects.length, countLabel: `${subjects.length} subjects`,
      done: subjects.length > 0,
      importMode: 'subjects',
    },
    {
      id: 'faculty', label: 'Faculty', title: 'Add faculty members',
      hint: 'Teachers, the subjects they teach, their days, hours and limits.',
      icon: Users, count: faculty.length, countLabel: `${faculty.length} faculty`, done: faculty.length > 0,
      importMode: 'faculty',
    },
  ];

  const doneCount = steps.filter(s => s.done).length;
  const nextStep = steps.find(s => !s.done);
  return { steps, doneCount, total: steps.length, nextStep, allDone: !nextStep };
};
