import {
  Bell, BookOpen, CalendarDays, FileSpreadsheet, Inbox, KeyRound, LogOut, Moon, Settings2, BarChart3, Users, UserCheck, Zap, KeyRound as LoginsIcon,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useTimetableStore } from "@/store/timetableStore";
import { useUiStore } from "@/store/uiStore";
import { authAPI } from "@/lib/api";
import { collegeDisplayName } from "@/components/shared/Brand";
import ChangePasswordDialog from "@/components/shared/ChangePasswordDialog";
import { InstallAppRow } from "@/components/shared/InstallApp";
import { Group, ProfileCard, Row } from "@/components/shared/MeKit";
import { facultyAttendanceOn, isoDate } from "@/lib/dailyStatus";
import { notificationsForUser } from "@/lib/notifications";
import { publishState } from "@/lib/publish";

/** Admin (HOD) "Me": profile + college at a glance + shortcuts + account. Phone-app style. */
const AdminMe = () => {
  const {
    currentUser, collegeConfig, faculty, subjects, classrooms, semesters, timetableEntries,
    leaveEntries, requests, conflicts, notifications, isDarkMode, toggleDarkMode,
  } = useTimetableStore();
  const openImport = useUiStore(s => s.openImport);

  const divisions = semesters.reduce((n, s) => n + s.divisions.length, 0);
  const weekly = new Set(timetableEntries.map(e => (e.groupKey ? `${e.groupKey}|${e.day}|${e.startTime}` : e.id))).size;
  const waiting = new Set(leaveEntries.filter(l => l.status === "pending").map(l => l.groupId || l.id)).size
    + requests.filter(r => r.status === "pending" && r.type !== "leave").length;
  const absentToday = facultyAttendanceOn(faculty, isoDate(new Date()), leaveEntries).filter(a => !a.present).length;
  const clashes = conflicts.filter(c => c.severity === "error").length;
  const published = publishState(timetableEntries, useTimetableStore(s => s.publishInfo));
  const unread = notificationsForUser(notifications, currentUser).filter(n => !n.isRead).length;

  const logout = () => { useTimetableStore.getState().setCurrentUser(null); authAPI.logout(); };

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-2">
      <ProfileCard
        name={currentUser?.name || "Admin"}
        lines={[currentUser?.email || "", collegeDisplayName(collegeConfig.collegeName)]}
        chips={[{ label: "Admin / HOD" }]}
        stats={[
          { value: subjects.length, label: "Subjects" },
          { value: faculty.length, label: "Faculty" },
          { value: divisions, label: "Divisions" },
          { value: weekly, label: "Lectures / wk" },
        ]}
      />

      <Group title="Today">
        <Row icon={Inbox} label="Leave applications & requests" to="/app/leave" badge={waiting}
          sub={waiting ? `${waiting} waiting for your decision` : "Nothing waiting"} />
        <Row icon={UserCheck} label="Teachers on leave today" to="/app/leave"
          sub={absentToday ? `${absentToday} absent — arrange substitutes` : "Everyone present"} />
        <Row icon={CalendarDays} label="Timetable" to="/app/timetable"
          sub={weekly === 0 ? "Not generated yet" : `${weekly} lectures a week · ${published === "published" ? "published" : published === "changed" ? "unpublished changes" : "draft"}${clashes ? ` · ${clashes} clash${clashes === 1 ? "" : "es"}` : " · no clashes"}`} />
        <Row icon={Bell} label="Notifications" to="/app/notifications" badge={unread} sub="Announcements and updates" />
      </Group>

      <Group title="Manage college">
        <Row icon={Zap} label="Generate timetable" to="/app/generator" sub="Clash-free week from your data" />
        <Row icon={LoginsIcon} label="People & logins" to="/app/accounts" sub="Admins, teacher logins, student import" />
        <Row icon={BookOpen} label="Subjects" to="/app/subjects" sub={`${subjects.length} subject${subjects.length === 1 ? "" : "s"}`} />
        <Row icon={Users} label="Faculty" to="/app/faculty" sub={`${faculty.length} teacher${faculty.length === 1 ? "" : "s"} · days, hours, load`} />
        <Row icon={Settings2} label="College settings" to="/app/settings" sub={`${classrooms.length} rooms · ${collegeConfig.workingDays.length} working days`} />
        <Row icon={BarChart3} label="Workload report" to="/app/reports" sub="Lectures per teacher, week or month" />
        <Row icon={FileSpreadsheet} label="Import from Excel" onClick={() => openImport()} sub="Faculty, subjects, rooms, slots" />
      </Group>

      <Group title="App">
        <Row icon={Moon} label="Dark mode" chevron={false}
          right={<Switch checked={isDarkMode} onCheckedChange={toggleDarkMode} aria-label="Dark mode" />} />
        <InstallAppRow Row={Row} />
      </Group>

      <Group title="Account">
        <ChangePasswordDialog trigger={(open) => <Row icon={KeyRound} label="Change password" onClick={open} />} />
        <Row icon={LogOut} label="Log out" onClick={logout} danger chevron={false} />
      </Group>
    </div>
  );
};

export default AdminMe;
