import { cn } from "@/lib/utils";

/** Footer credit; opens the portfolio in a new tab. */
const MadeBy = ({ className }: { className?: string }) => (
  <p className={cn("text-center text-xs text-muted-foreground print:hidden", className)}>
    Made by{" "}
    <a
      href="https://meetdave.tech"
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block py-2 font-semibold text-foreground underline-offset-4 hover:underline"
    >
      Meet G. Dave
    </a>
  </p>
);

export default MadeBy;
