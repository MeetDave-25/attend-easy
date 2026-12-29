import { cn } from "@/lib/utils";

export const BRAND = {
  short: "LJCCA",
  full: "LJ College of Computer Applications (LJCCA)",
  sheetTitle: "L.J. College of Computer Application",
  programme: "BCA",
  app: "LJCCA Smart Timetable",
  tagline: "Timetable · Attendance · Campus",
  logo: "/ljcca-logo.png",
};

/** College name from settings, or LJCCA when it is still the placeholder. */
export const collegeDisplayName = (name?: string) =>
  name && name.trim() && name.trim() !== "My College" ? name.trim() : BRAND.short;

/** The college crest. */
export const BrandLogo = ({ size = 40, className }: { size?: number; className?: string }) => (
  <img
    src={BRAND.logo}
    alt={`${BRAND.short} logo`}
    width={size}
    height={size}
    className={cn("brand-logo shrink-0", className)}
    style={{ width: size, height: size }}
    draggable={false}
  />
);
