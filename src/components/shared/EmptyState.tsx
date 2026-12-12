import type { LucideIcon } from "lucide-react";
import { FileSpreadsheet, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiStore, type ImportMode } from "@/store/uiStore";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  addLabel?: string;
  onAdd?: () => void;
  importMode?: ImportMode;
  /** Extra hint, e.g. what to fill in. */
  tip?: string;
}

/** Shown when a list has no data yet: says what to do and offers Add / Import buttons. */
const EmptyState = ({ icon: Icon, title, description, addLabel, onAdd, importMode, tip }: EmptyStateProps) => {
  const openImport = useUiStore((s) => s.openImport);
  return (
    <div className="empty-state">
      <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary grid place-items-center mb-4">
        <Icon className="w-7 h-7" />
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="text-sm text-muted-foreground mt-1 max-w-md">{description}</p>
      <div className="flex flex-wrap justify-center gap-3 mt-6">
        {onAdd && (
          <Button variant="gradient" onClick={onAdd} className="gap-2">
            <Plus className="w-4 h-4" /> {addLabel ?? "Add"}
          </Button>
        )}
        {importMode && (
          <Button variant="outline" onClick={() => openImport(importMode)} className="gap-2">
            <FileSpreadsheet className="w-4 h-4" /> Import from Excel
          </Button>
        )}
      </div>
      {tip && <p className="text-xs text-muted-foreground mt-4 max-w-md">{tip}</p>}
    </div>
  );
};

export default EmptyState;
