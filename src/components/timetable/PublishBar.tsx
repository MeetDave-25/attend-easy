import { useState } from "react";
import { CheckCircle2, EyeOff, Megaphone, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { syncAPI } from "@/lib/api";
import { entryKey, publishState } from "@/lib/publish";
import { useTimetableStore } from "@/store/timetableStore";
import { useUiStore } from "@/store/uiStore";
import { cn } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Admin: is the timetable a draft or published, with Publish / Unpublish. */
const PublishBar = () => {
  const { timetableEntries, publishInfo, setPublishInfo, conflicts, addNotification } = useTimetableStore();
  const syncStatus = useUiStore(s => s.syncStatus);
  const [ask, setAsk] = useState<"publish" | "unpublish" | null>(null);
  const [busy, setBusy] = useState(false);
  if (timetableEntries.length === 0 && !publishInfo) return null;

  const state = publishState(timetableEntries, publishInfo);
  const saved = syncStatus === "saved";
  const problems = conflicts.filter(c => c.severity === "error").length;

  const run = async () => {
    setBusy(true);
    try {
      if (ask === "publish") {
        const info = await syncAPI.publish(timetableEntries.map(entryKey));
        setPublishInfo(info);
        addNotification({ type: "timetable_published", title: "Timetable published", message: "The latest class timetable is ready. Open your timetable to see it.", forRole: "all" });
        toast.success("Published. Teachers and students can see it now.");
      } else {
        await syncAPI.unpublish();
        setPublishInfo(null);
        toast.success("Unpublished. Teachers and students no longer see a timetable.");
      }
      setAsk(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not publish. Please try again."); }
    finally { setBusy(false); }
  };

  const view = {
    none: { icon: PencilLine, title: "Draft – not published", text: "Teachers and students cannot see this timetable yet.", tone: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20" },
    changed: { icon: PencilLine, title: "You have unpublished changes", text: `Teachers and students still see the version published on ${publishInfo ? when(publishInfo.at) : ""}.`, tone: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20" },
    published: { icon: CheckCircle2, title: "Published", text: `Teachers and students see this timetable${publishInfo ? ` (since ${when(publishInfo.at)})` : ""}.`, tone: "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/20" },
  }[state];

  return (
    <>
      <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border p-4", view.tone)}>
        <view.icon className="h-5 w-5 shrink-0" />
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-semibold">{view.title}</p>
          <p className="text-sm text-muted-foreground">{view.text}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {publishInfo && <Button variant="outline" onClick={() => setAsk("unpublish")} disabled={busy} className="gap-2"><EyeOff className="h-4 w-4" /> Unpublish</Button>}
          {state !== "published" && timetableEntries.length > 0 && (
            <Button onClick={() => setAsk("publish")} disabled={busy || !saved} className="gap-2" title={saved ? undefined : "Waiting for your changes to be saved"}>
              <Megaphone className="h-4 w-4" /> {!saved ? "Saving first…" : state === "changed" ? "Publish changes" : "Publish timetable"}
            </Button>
          )}
        </div>
      </div>
      <Dialog open={ask !== null} onOpenChange={o => { if (!o && !busy) setAsk(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{ask === "unpublish" ? "Unpublish the timetable?" : "Publish this timetable?"}</DialogTitle>
            <DialogDescription>
              {ask === "unpublish"
                ? "Teachers and students will see no timetable until you publish again. Your draft is not deleted."
                : `All teachers and students will see these ${timetableEntries.length} lectures and get a notification.`}
            </DialogDescription>
          </DialogHeader>
          {ask === "publish" && problems > 0 && (
            <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
              This timetable has {problems} problem{problems === 1 ? "" : "s"} (see Conflicts). You can still publish it.
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAsk(null)} disabled={busy}>Cancel</Button>
            <Button onClick={() => void run()} disabled={busy}>{busy ? "Please wait…" : ask === "unpublish" ? "Unpublish" : "Publish"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default PublishBar;
