import { Bell, Search, ChevronRight, Calendar, FileSpreadsheet, Moon, Sun } from "lucide-react";
import { BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import SyncStatus from "./SyncStatus";
import { NotificationPermissionButton } from "@/lib/liveNotifications";
import { motion } from "framer-motion";
import { useLocation, Link } from "react-router-dom";
import { useTimetableStore } from "@/store/timetableStore";
import { cn } from "@/lib/utils";
import { notificationsForUser } from "@/lib/notifications";

interface TopBarProps {
  onOpenImport?: () => void;
}

const tabLabels: Record<string, string> = {
  dashboard: "Dashboard",
  faculty: "Faculty Management",
  subjects: "Subject Management",
  classrooms: "Classroom Management",
  semesters: "Semesters & Divisions",
  timeslots: "Lecture Slots",
  settings: "College Settings",
  generator: "Timetable Generator",
  timetable: "View Timetable",
  conflicts: "Conflict Checker",
  search: "Search Timetable",
  requests: "Faculty Requests",
  leave: "Leave & Substitutes",
  accounts: "People & Logins",
  me: "Me",
  reports: "Workload Report",
  notifications: "Notifications",
  downloads: "Downloads & Export",
};

const TopBar = ({ onOpenImport }: TopBarProps) => {
  const { notifications, currentUser, collegeConfig, isDarkMode, toggleDarkMode } = useTimetableStore();
  const location = useLocation();
  const activeTab = location.pathname.split("/")[2] || "dashboard";
  const unreadCount = notificationsForUser(notifications, currentUser).filter((n) => !n.isRead).length;
  const facultyTab = new URLSearchParams(location.search).get("tab");
  const pageTitle = currentUser?.role === "faculty" && activeTab === "dashboard"
    ? (facultyTab === "week" ? "My week" : facultyTab === "leave" ? "Leave & requests" : facultyTab === "me" ? "Me" : "Today")
    : (tabLabels[activeTab] || activeTab);

  return (
    <motion.header
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      className="app-topbar h-14 lg:h-16 mt-0 lg:mt-4 mx-0 lg:mx-6 mb-1 lg:mb-4 flex items-center justify-between px-3 sm:px-5 border-b lg:border border-border/80 bg-card/90 backdrop-blur-2xl z-30 lg:rounded-2xl shadow-sm sticky top-0 lg:relative"
    >
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm min-w-0">
        <BrandLogo size={30} className="lg:hidden" />
        <span className="text-muted-foreground font-medium hidden lg:inline">{collegeDisplayName(collegeConfig.collegeName)}</span>
        <ChevronRight className="w-4 h-4 text-muted-foreground/40 hidden lg:inline" />
        <span className="font-bold text-foreground truncate text-[15px] lg:text-sm">{pageTitle}</span>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 shrink-0">
        <SyncStatus />


        {/* Excel Import */}
        {onOpenImport && currentUser?.role === "hod" && (
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.97 }}
            onClick={onOpenImport}
            id="topbar-import"
            className="hidden sm:flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white shadow-md transition-all hover:shadow-lg"
            style={{ background: "linear-gradient(135deg, hsl(142,72%,32%), hsl(158,64%,38%))" }}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span className="hidden sm:inline">Import Excel</span>
          </motion.button>
        )}

        {/* Dark Mode Toggle */}
        <button
          onClick={toggleDarkMode}
          className="hidden sm:inline-flex p-2 rounded-xl border border-border bg-card hover:bg-muted transition-colors"
          title="Toggle theme"
        >
          {isDarkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-muted-foreground" />}
        </button>

        <NotificationPermissionButton className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted" />

        {/* Notifications */}
        <Link
          to="/app/notifications"
          id="topbar-notifications"
          className="relative p-2 rounded-xl border border-border bg-card hover:bg-muted transition-colors"
        >
          <Bell className="w-4 h-4 text-muted-foreground" />
          {unreadCount > 0 && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </motion.span>
          )}
        </Link>

        {/* Today's Date */}
        <div className="hidden lg:flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card text-sm">
          <Calendar className="w-3.5 h-3.5 text-primary" />
          <span className="text-muted-foreground font-medium">
            {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
          </span>
        </div>
      </div>
    </motion.header>
  );
};

export default TopBar;
