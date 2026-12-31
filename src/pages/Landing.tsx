import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import {
  ArrowRight, BellRing, CalendarCheck2, CalendarDays, CalendarX2, ClipboardList,
  GraduationCap, MapPin, Moon, ShieldCheck, Sun, UserCheck, Users,
} from "lucide-react";
import { useTimetableStore } from "@/store/timetableStore";
import { BrandLogo, collegeDisplayName } from "@/components/shared/Brand";
import MadeBy from "@/components/shared/MadeBy";

const sample = [
  { time: "09:00", subject: "Data Structures", room: "Room 204", state: "done" },
  { time: "10:00", subject: "Database Practical · B1", room: "LAB 18", state: "now" },
  { time: "11:00", subject: "Operating Systems", room: "Room 204", state: "next" },
  { time: "12:00", subject: "Java Programming", room: "Room 204", state: "sub", note: "Substitute: Prof. Shah" },
];

const audiences = [
  {
    icon: GraduationCap, title: "For students",
    points: ["Today's classes and rooms at a glance", "See cancelled lectures and substitutes instantly", "College updates as phone notifications"],
  },
  {
    icon: Users, title: "For faculty",
    points: ["Your full week, including substitute duties", "Apply for leave in seconds", "Lectures adjust automatically while you are away"],
  },
  {
    icon: ShieldCheck, title: "For administration",
    points: ["Clash-free timetable in one click", "Labs, batches and combined lectures handled", "Monthly lecture report for every professor"],
  },
];

const steps = [
  { icon: ClipboardList, title: "Add college data", text: "Rooms, years & divisions, faculty and subjects — typed in or imported from Excel." },
  { icon: CalendarCheck2, title: "Generate", text: "No teacher, room or class is ever double-booked. Labs and batches included." },
  { icon: BellRing, title: "Stay updated", text: "Leave, substitutes and changes reach students and faculty right away." },
];

const Landing = () => {
  const { isDarkMode, toggleDarkMode, collegeConfig } = useTimetableStore();
  const college = collegeDisplayName(collegeConfig.collegeName);

  return (
    <div className="portal min-h-screen text-foreground">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-3" aria-label={`${college} home`}>
            <BrandLogo size={40} />
            <span className="leading-tight">
              <span className="block font-extrabold tracking-tight">{college}</span>
              <span className="block text-xs text-muted-foreground">Smart Timetable</span>
            </span>
          </Link>
          <nav className="flex items-center gap-2">
            <a href="#who" className="hidden sm:inline-block rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground">Who it's for</a>
            <a href="#how" className="hidden sm:inline-block rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground">How it works</a>
            <button onClick={toggleDarkMode} className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-card hover:bg-muted"
              title="Toggle theme" aria-label="Toggle light or dark theme">
              {isDarkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <Link to="/login" className="gradient-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold">
              Sign in <ArrowRight className="h-4 w-4" />
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Welcome band */}
        <section className="brand-hero relative mt-6 overflow-hidden rounded-3xl px-6 py-10 sm:px-10 md:py-14">
          <div className="relative z-10 grid items-center gap-10 md:grid-cols-[1.1fr_1fr]">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold tracking-wide text-white/85">
                <span className="h-1.5 w-1.5 rounded-full bg-[hsl(350_85%_58%)]" /> Welcome to {college}
              </p>
              <h1 className="mt-4 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl md:text-5xl">
                Your college timetable,<br className="hidden sm:block" /> always up to date.
              </h1>
              <p className="mt-4 max-w-lg text-base text-white/80">
                Classes, rooms, labs, faculty leave and substitutes — one simple place for students, faculty and administration.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link to="/login" className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-[hsl(252_62%_28%)] shadow-[0_2px_0_hsl(250_40%_80%),0_10px_24px_-10px_rgba(0,0,0,0.5)] hover:-translate-y-px transition-transform">
                  Sign in <ArrowRight className="h-4 w-4" />
                </Link>
                <a href="#who" className="inline-flex items-center gap-2 rounded-xl border border-white/30 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10">
                  Learn more
                </a>
              </div>
            </div>

            {/* Crest + sample "today" card */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: 0.1 }} className="relative mx-auto w-full max-w-sm">
              <div className="absolute -top-8 -right-2 z-10 rounded-2xl bg-white p-2 shadow-[0_14px_30px_-12px_rgba(0,0,0,0.55)]">
                <BrandLogo size={84} />
              </div>
              <div className="rounded-2xl bg-card p-4 text-foreground shadow-[var(--shadow-3d-hover)]">
                <div className="mb-3 flex items-center justify-between">
                  <p className="flex items-center gap-2 text-sm font-bold"><CalendarDays className="h-4 w-4 text-primary" /> Today · Sem 4 · Div A</p>
                </div>
                <ol className="space-y-2">
                  {sample.map(s => (
                    <li key={s.time} className={`flex items-center gap-3 rounded-xl border p-2.5 ${s.state === "now" ? "border-primary bg-primary/5" : "border-border"} ${s.state === "done" ? "opacity-60" : ""}`}>
                      <span className="w-12 text-xs font-bold tabular-nums text-muted-foreground">{s.time}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{s.subject}</span>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3" />{s.room}</span>
                        {s.note && <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">{s.note}</span>}
                      </span>
                      {s.state === "now" && <span className="rounded-full bg-[hsl(350_80%_44%)] px-2 py-0.5 text-[10px] font-bold text-white">NOW</span>}
                    </li>
                  ))}
                </ol>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Who it's for */}
        <section id="who" className="py-14 scroll-mt-20">
          <div className="mb-8 text-center">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Made for everyone at {college}</h2>
            <p className="mt-2 text-muted-foreground">Sign in with your college account to see your own view.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {audiences.map((a) => (
              <article key={a.title} className="brand-card p-6">
                <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-accent text-primary"><a.icon className="h-5 w-5" /></div>
                <h3 className="text-lg font-bold">{a.title}</h3>
                <ul className="mt-3 space-y-2">
                  {a.points.map(p => (
                    <li key={p} className="flex items-start gap-2 text-sm text-muted-foreground">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(350_80%_46%)]" />{p}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="pb-14 scroll-mt-20">
          <div className="brand-card p-6 sm:p-8">
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">How it works</h2>
            <ol className="mt-6 grid gap-6 md:grid-cols-3">
              {steps.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span>
                  <span>
                    <span className="flex items-center gap-2 font-bold"><s.icon className="h-4 w-4 text-primary" />{s.title}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{s.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {[
              { icon: CalendarX2, text: "Teacher on leave? Their lectures update for everyone automatically." },
              { icon: UserCheck, text: "Free teachers are suggested as substitutes." },
              { icon: BellRing, text: "Phone notifications for timetable changes." },
            ].map(f => (
              <div key={f.text} className="flex items-start gap-3 rounded-2xl border border-border bg-card/70 p-4 text-sm">
                <f.icon className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(350_80%_46%)]" />{f.text}
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <span className="flex items-center gap-2"><BrandLogo size={24} /> {college} · Smart Timetable</span>
          <MadeBy className="text-sm" />
          <span>© {new Date().getFullYear()} {college}</span>
        </div>
      </footer>
    </div>
  );
};

export default Landing;
