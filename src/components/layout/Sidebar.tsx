import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard, Calendar, AlertTriangle, Download, Bell, LogOut, X, Zap,
  PanelLeftClose, PanelLeftOpen, Check, FileSpreadsheet, Moon, Sun, BarChart3, UserCheck, KeyRound,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTimetableStore } from "@/store/timetableStore";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { getInitials } from "@/lib/utils";
import { notificationsForUser } from "@/lib/notifications";
import { useSetupSteps } from "@/lib/setupSteps";
import { toast } from "sonner";
import { NavLink } from "../NavLink";
import { useUiStore } from "@/store/uiStore";
import { BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import ChangePasswordDialog from "@/components/shared/ChangePasswordDialog";
import { InstallAppButton } from "@/components/shared/InstallApp";

interface SidebarProps {
  onOpenImport?: () => void;
}

interface Item {
  id: string;
  label: string;
  icon: LucideIcon;
  roles?: string[];
  badge?: number;
  badgeTone?: "red" | "muted";
}

const Sidebar = ({ onOpenImport }: SidebarProps) => {
  // Desktop: always visible. Phone: a drawer opened from the bottom bar's "More".
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const menuOpen = useUiStore((s) => s.menuOpen);
  const setMenuOpen = useUiStore((s) => s.setMenuOpen);
  const isOpen = isDesktop || menuOpen;
  const setIsOpen = (open: boolean) => setMenuOpen(open);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const { currentUser, notifications, collegeConfig, toggleDarkMode, isDarkMode, conflicts, timetableEntries } = useTimetableStore();
  const { steps, doneCount, total } = useSetupSteps();
  const role = currentUser?.role || "student";
  const isAdmin = role === "hod";

  const unreadCount = notificationsForUser(notifications, currentUser).filter((n) => !n.isRead).length;
  const errorCount = conflicts.filter((c) => c.severity === "error").length;

  useEffect(() => {
    document.documentElement.classList.toggle("sidebar-collapsed", isCollapsed);
    return () => document.documentElement.classList.remove("sidebar-collapsed");
  }, [isCollapsed]);

  const handleLogout = () => {
    useTimetableStore.getState().setCurrentUser(null);
    toast.info("Logged out successfully");
    window.location.href = "/login";
  };

  const closeOnMobile = () => {
    if (window.innerWidth < 1024) setIsOpen(false);
  };

  const timetableItems = ([
    { id: "generator", label: "Generate Timetable", icon: Zap, roles: ["hod"] },
    { id: "timetable", label: "View Timetable", icon: Calendar, badge: timetableEntries.length || undefined, badgeTone: "muted" },
    { id: "reports", label: "Workload Report", icon: BarChart3, roles: ["hod"] },
    { id: "leave", label: "Leave & Substitutes", icon: UserCheck, roles: ["hod"] },
    { id: "accounts", label: "People & Logins", icon: KeyRound, roles: ["hod"] },
    { id: "conflicts", label: "Conflicts", icon: AlertTriangle, roles: ["hod"], badge: errorCount || undefined, badgeTone: "red" },
    { id: "downloads", label: "Downloads", icon: Download },
  ] as Item[]).filter((i) => !i.roles || i.roles.includes(role));

  const otherItems: Item[] = [
    { id: "notifications", label: "Notifications", icon: Bell, badge: unreadCount || undefined, badgeTone: "red" },
  ];

  const renderItem = (item: Item, prefix?: React.ReactNode) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.id}
        to={`/app/${item.id}`}
        onClick={closeOnMobile}
        className={cn("sidebar-item w-full", isCollapsed && "lg:justify-center lg:px-0")}
        activeClassName="active"
        title={isCollapsed ? item.label : undefined}
      >
        {prefix ?? <Icon className="sidebar-item-icon" />}
        <span className={cn("flex-1 text-left truncate", isCollapsed && "lg:hidden")}>{item.label}</span>
        {item.badge ? (
          <span className={cn(
            "nav-badge",
            item.badgeTone === "red" ? "nav-badge-red" : "nav-badge-muted",
            isCollapsed && "lg:hidden",
          )}>
            {item.badge > 99 ? "99+" : item.badge}
          </span>
        ) : null}
      </NavLink>
    );
  };

  return (
    <>
      {/* Mobile overlay */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-[55] lg:hidden"
            onClick={() => setIsOpen(false)}
          />
        )}
      </AnimatePresence>

      <motion.aside
        initial={false}
        animate={{ x: isOpen ? 0 : -340, width: isDesktop ? (isCollapsed ? 88 : 280) : "min(300px, 86vw)" }}
        transition={{ type: "spring", damping: 30, stiffness: 250 }}
        className={cn(
          "app-sidebar fixed left-0 lg:left-6 top-0 lg:top-6 h-full lg:h-[calc(100vh-3rem)] w-[min(300px,86vw)] lg:w-[280px] z-[60] lg:z-40 flex flex-col overflow-hidden rounded-r-3xl lg:rounded-3xl",
          isCollapsed && "sidebar-is-collapsed"
        )}
      >
        {/* Brand */}
        <div className="px-5 py-4 flex items-center gap-3 flex-shrink-0 border-b sidebar-divider">
          <BrandLogo size={isCollapsed ? 38 : 44} />
          <div className={cn("min-w-0 flex-1", isCollapsed && "lg:hidden")}>
            <p className="font-extrabold text-[16px] leading-tight truncate tracking-tight">{collegeDisplayName(collegeConfig.collegeName)}</p>
            <p className="text-xs sidebar-muted truncate">Smart Timetable</p>
          </div>
          <button
            onClick={() => setIsCollapsed((v) => !v)}
            className="sidebar-collapse-button hidden lg:grid"
            title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
          <button onClick={() => setIsOpen(false)} className="sidebar-icon-btn lg:hidden ml-auto" aria-label="Close menu">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation (scrolls) */}
        <nav className="sidebar-scroll flex-1 overflow-y-auto px-3 py-3 space-y-5">
          <div className="space-y-0.5">
            {renderItem({ id: "dashboard", label: "Dashboard", icon: LayoutDashboard })}
          </div>

          {isAdmin && (
            <div>
              <div className={cn("flex items-center justify-between px-3 mb-1.5", isCollapsed && "lg:hidden")}>
                <p className="nav-group-label !px-0 !mb-0">Set up your college</p>
                <span className="text-[11px] font-semibold sidebar-muted">{doneCount}/{total}</span>
              </div>
              <div className={cn("mx-3 mb-2 h-1 rounded-full sidebar-track overflow-hidden", isCollapsed && "lg:hidden")}>
                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(doneCount / total) * 100}%` }} />
              </div>
              <div className="space-y-0.5">
                {steps.map((step, index) =>
                  renderItem(
                    { id: step.id, label: step.label, icon: step.icon },
                    <span className={cn("step-dot", step.done && "step-dot-done")} title={step.done ? "Done" : `Step ${index + 1}`}>
                      {step.done ? <Check className="w-3 h-3" strokeWidth={3} /> : index + 1}
                    </span>
                  )
                )}
              </div>
            </div>
          )}

          <div>
            <p className={cn("nav-group-label mb-1.5", isCollapsed && "lg:hidden")}>Timetable</p>
            <div className="space-y-0.5">{timetableItems.map((i) => renderItem(i))}</div>
          </div>

          <div>
            <p className={cn("nav-group-label mb-1.5", isCollapsed && "lg:hidden")}>Updates</p>
            <div className="space-y-0.5">{otherItems.map((i) => renderItem(i))}</div>
          </div>
        </nav>

        {/* Footer */}
        <div className="p-3 border-t sidebar-divider flex-shrink-0 space-y-2">
          {!isCollapsed && <InstallAppButton className="w-full justify-center" />}
          {isAdmin && onOpenImport && (
            <button
              onClick={onOpenImport}
              className={cn("sidebar-import w-full", isCollapsed && "lg:justify-center lg:px-0")}
              title="Import data from Excel"
            >
              <FileSpreadsheet className="w-4 h-4 flex-shrink-0" />
              <span className={cn(isCollapsed && "lg:hidden")}>Import from Excel</span>
            </button>
          )}

          <div className={cn("flex items-center gap-2.5 px-2 py-2 rounded-xl sidebar-user", isCollapsed && "lg:flex-col lg:px-0")}>
            <Avatar className="w-8 h-8 flex-shrink-0">
              <AvatarFallback className="text-xs bg-primary text-primary-foreground">
                {getInitials(currentUser?.name || "User")}
              </AvatarFallback>
            </Avatar>
            <div className={cn("flex-1 min-w-0", isCollapsed && "lg:hidden")}>
              <p className="text-sm font-semibold truncate">{currentUser?.name || "User"}</p>
              <p className="text-xs sidebar-muted">{isAdmin ? "Admin / HOD" : role === "faculty" ? "Faculty" : "Student"}</p>
            </div>
            <button
              onClick={toggleDarkMode}
              className="sidebar-icon-btn"
              title={isDarkMode ? "Light mode" : "Dark mode"}
              aria-label={isDarkMode ? "Switch to light mode" : "Switch to dark mode"}
            >
              {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <ChangePasswordDialog trigger={(open) => (
              <button onClick={open} className="sidebar-icon-btn" title="Change password" aria-label="Change password">
                <KeyRound className="w-4 h-4" />
              </button>
            )} />
            <button onClick={handleLogout} className="sidebar-icon-btn hover:!text-red-500 hidden lg:grid" title="Log out" aria-label="Log out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          <button onClick={handleLogout} className="lg:hidden w-full flex items-center justify-center gap-2 rounded-xl border border-red-200 dark:border-red-900 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400">
            <LogOut className="w-4 h-4" /> Log out
          </button>
        </div>
      </motion.aside>
    </>
  );
};

export default Sidebar;
