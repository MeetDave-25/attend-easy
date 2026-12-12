import { Link, useLocation } from "react-router-dom";
import {
  Bell, CalendarDays, CalendarRange, CalendarX2, Home, LayoutGrid, UserCheck, Zap, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTimetableStore } from "@/store/timetableStore";
import { useUiStore } from "@/store/uiStore";
import { notificationsForUser } from "@/lib/notifications";

interface Tab { to: string; label: string; icon: LucideIcon; match: (path: string, tab: string | null) => boolean; badge?: number }

/**
 * Phone bottom tab bar (hidden on desktop). Admin and faculty get their own main actions;
 * "More" opens the full menu drawer.
 */
const BottomNav = () => {
  const { pathname, search } = useLocation();
  const tab = new URLSearchParams(search).get("tab");
  const { currentUser, notifications, conflicts } = useTimetableStore();
  const setMenuOpen = useUiStore((s) => s.setMenuOpen);
  const menuOpen = useUiStore((s) => s.menuOpen);
  const unread = notificationsForUser(notifications, currentUser).filter((n) => !n.isRead).length;
  const errors = conflicts.filter((c) => c.severity === "error").length;
  const page = pathname.split("/")[2] || "dashboard";

  const tabs: Tab[] = currentUser?.role === "faculty"
    ? [
      { to: "/app/dashboard", label: "Today", icon: CalendarDays, match: (p, t) => p === "dashboard" && (!t || t === "today") },
      { to: "/app/dashboard?tab=week", label: "My week", icon: CalendarRange, match: (p, t) => p === "dashboard" && t === "week" },
      { to: "/app/dashboard?tab=leave", label: "Leave", icon: CalendarX2, match: (p, t) => p === "dashboard" && t === "leave" },
      { to: "/app/notifications", label: "Updates", icon: Bell, match: (p) => p === "notifications", badge: unread },
    ]
    : [
      { to: "/app/dashboard", label: "Home", icon: Home, match: (p) => p === "dashboard" },
      { to: "/app/timetable", label: "Timetable", icon: CalendarDays, match: (p) => p === "timetable" },
      { to: "/app/generator", label: "Generate", icon: Zap, match: (p) => p === "generator", badge: errors },
      { to: "/app/leave", label: "Leave", icon: UserCheck, match: (p) => p === "leave" },
    ];

  return (
    <nav className="bottom-nav lg:hidden" aria-label="Main">
      {tabs.map((t) => {
        const active = !menuOpen && t.match(page, tab);
        return (
          <Link key={t.label} to={t.to} className={cn("bottom-nav-item", active && "active")} aria-current={active ? "page" : undefined}
            onClick={() => setMenuOpen(false)}>
            <span className="relative">
              <t.icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 1.9} />
              {t.badge ? <span className="bottom-nav-badge">{t.badge > 9 ? "9+" : t.badge}</span> : null}
            </span>
            <span>{t.label}</span>
          </Link>
        );
      })}
      <button type="button" className={cn("bottom-nav-item", menuOpen && "active")} onClick={() => setMenuOpen(!menuOpen)} aria-label="More: open the full menu">
        <LayoutGrid className="h-[22px] w-[22px]" strokeWidth={menuOpen ? 2.4 : 1.9} />
        <span>More</span>
      </button>
    </nav>
  );
};

export default BottomNav;
