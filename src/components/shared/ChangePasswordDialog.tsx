import { useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authAPI } from "@/lib/api";
import { useTimetableStore } from "@/store/timetableStore";

/** Change-password dialog for any signed-in user (needs the server; offline demo accounts have no password). */
const ChangePasswordDialog = ({ trigger }: { trigger: (open: () => void) => React.ReactNode }) => {
  const currentUser = useTimetableStore(s => s.currentUser);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const offline = currentUser?.id?.startsWith("local-");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 6) return toast.error("The new password must be at least 6 characters.");
    if (next !== confirm) return toast.error("The two new passwords don't match.");
    setBusy(true);
    try {
      await authAPI.changePassword(current, next);
      toast.success("Password changed. Use the new password next time you sign in.");
      setOpen(false); setCurrent(""); setNext(""); setConfirm("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change the password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {trigger(() => setOpen(true))}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-primary" /> Change password</DialogTitle></DialogHeader>
          {offline ? (
            <p className="text-sm text-muted-foreground">
              You are using an offline demo account, which has no password. Sign in with your college account to change your password.
            </p>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5"><Label htmlFor="cp-current">Current password</Label>
                <Input id="cp-current" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} required /></div>
              <div className="space-y-1.5"><Label htmlFor="cp-new">New password</Label>
                <Input id="cp-new" type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} required minLength={6} /></div>
              <div className="space-y-1.5"><Label htmlFor="cp-confirm">Repeat new password</Label>
                <Input id="cp-confirm" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required minLength={6} /></div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Change password"}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ChangePasswordDialog;
