import { useState } from "react";
import { Download, MoreVertical, Share, SquarePlus, X, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePwaInstall } from "@/lib/pwaInstall";
import { BrandLogo } from "@/components/shared/Brand";
import { cn } from "@/lib/utils";

/** Step-by-step help when the browser can't install with one tap (iPhone, or before Chrome offers it). */
const InstallHelp = ({ open, onOpenChange, mode }: { open: boolean; onOpenChange: (o: boolean) => void; mode: string }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-sm">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5 text-primary" /> Install the app</DialogTitle></DialogHeader>
      {mode === "ios-other-browser" ? (
        <p className="text-sm text-muted-foreground">On iPhone, apps can only be installed from <strong className="text-foreground">Safari</strong>. Open this page in Safari, then follow the steps there.</p>
      ) : mode === "ios" ? (
        <ol className="space-y-3 text-sm">
          <li className="flex gap-3"><span className="step-dot">1</span><span>Tap the <strong>Share</strong> button <Share className="inline h-4 w-4 -mt-0.5" /> at the bottom of Safari.</span></li>
          <li className="flex gap-3"><span className="step-dot">2</span><span>Scroll and tap <strong>Add to Home Screen</strong> <SquarePlus className="inline h-4 w-4 -mt-0.5" />.</span></li>
          <li className="flex gap-3"><span className="step-dot">3</span><span>Tap <strong>Add</strong>. The LJCCA app appears on your home screen.</span></li>
        </ol>
      ) : (
        <ol className="space-y-3 text-sm">
          <li className="flex gap-3"><span className="step-dot">1</span><span>Open the browser menu <MoreVertical className="inline h-4 w-4 -mt-0.5" /> (top-right in Chrome).</span></li>
          <li className="flex gap-3"><span className="step-dot">2</span><span>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span></li>
          <li className="flex gap-3"><span className="step-dot">3</span><span>Confirm. The LJCCA app opens full-screen from your home screen, like any app.</span></li>
        </ol>
      )}
      <p className="text-xs text-muted-foreground">It's the same app as the website — always up to date, no app store needed.</p>
    </DialogContent>
  </Dialog>
);

/** "Install app" button. Hidden once installed (or inside the Android APK). */
export const InstallAppButton = ({ className, variant = "outline", label = "Install app" }: { className?: string; variant?: "outline" | "default" | "ghost"; label?: string }) => {
  const { mode, install } = usePwaInstall();
  const [help, setHelp] = useState(false);
  if (mode === "installed" || mode === "none") return null;
  const onClick = async () => {
    if (mode === "prompt") {
      const ok = await install();
      if (ok) toast.success("Installed! Open LJCCA from your home screen.");
    } else setHelp(true);
  };
  return (
    <>
      <Button type="button" variant={variant} onClick={() => void onClick()} className={cn("gap-2", className)}>
        <Download className="h-4 w-4" /> {label}
      </Button>
      <InstallHelp open={help} onOpenChange={setHelp} mode={mode} />
    </>
  );
};

const DISMISS_KEY = "ljcca_install_banner_dismissed";

/** One-time banner on phones inviting people to install the app. */
export const InstallBanner = () => {
  const { mode, install } = usePwaInstall();
  const [hidden, setHidden] = useState(() => localStorage.getItem(DISMISS_KEY) === "1");
  const [help, setHelp] = useState(false);
  if (hidden || mode === "installed" || mode === "none" || mode === "manual") return null;
  const dismiss = () => { localStorage.setItem(DISMISS_KEY, "1"); setHidden(true); };
  return (
    <>
      <div className="lg:hidden mb-3 flex items-center gap-3 rounded-2xl border border-primary/20 bg-card p-3 shadow-sm">
        <BrandLogo size={36} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight">Get the LJCCA app</p>
          <p className="text-xs text-muted-foreground">Opens full-screen from your home screen.</p>
        </div>
        <Button size="sm" onClick={() => { if (mode === "prompt") void install().then(ok => { if (ok) dismiss(); }); else setHelp(true); }}>Install</Button>
        <button type="button" onClick={dismiss} aria-label="Not now" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
      </div>
      <InstallHelp open={help} onOpenChange={setHelp} mode={mode} />
    </>
  );
};

/** Settings-style row for the Me screens. Hidden once installed (or inside the Android APK). */
export const InstallAppRow = ({ Row }: { Row: (p: { icon: typeof Download; label: string; sub?: string; onClick?: () => void }) => JSX.Element }) => {
  const { mode, install } = usePwaInstall();
  const [help, setHelp] = useState(false);
  if (mode === "installed" || mode === "none") return null;
  return (
    <>
      <Row icon={Smartphone} label="Install the app" sub="Open LJCCA full-screen from your home screen"
        onClick={() => { if (mode === "prompt") void install().then(ok => { if (ok) toast.success("Installed! Open LJCCA from your home screen."); }); else setHelp(true); }} />
      <InstallHelp open={help} onOpenChange={setHelp} mode={mode} />
    </>
  );
};
