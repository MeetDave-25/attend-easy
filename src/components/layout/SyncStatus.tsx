import { CheckCircle2, CloudOff, Loader2, MonitorSmartphone, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/uiStore";

/** Small top-bar chip: is my data saved on the server (= visible to everyone)? */
const SyncStatus = () => {
  const status = useUiStore((s) => s.syncStatus);
  const message = useUiStore((s) => s.syncMessage);
  if (status === "idle") return null;
  const view = {
    loading: { icon: Loader2, text: "Loading", cls: "text-muted-foreground", spin: true },
    saving: { icon: Loader2, text: "Saving", cls: "text-muted-foreground", spin: true },
    saved: { icon: CheckCircle2, text: "Saved", cls: "text-emerald-700 dark:text-emerald-400", spin: false },
    error: { icon: message?.includes("reach") ? CloudOff : AlertTriangle, text: "Not saved", cls: "text-red-600 dark:text-red-400", spin: false },
    demo: { icon: MonitorSmartphone, text: "Demo", cls: "text-amber-700 dark:text-amber-400", spin: false },
  }[status];
  const Icon = view.icon;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold", view.cls)}
      title={message}
      role="status"
      aria-live="polite"
    >
      <Icon className={cn("h-3.5 w-3.5", view.spin && "animate-spin")} />
      <span className="hidden min-[380px]:inline">{view.text}</span>
    </span>
  );
};

export default SyncStatus;
