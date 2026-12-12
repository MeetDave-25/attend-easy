import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Volume2, VolumeX } from "lucide-react";

interface ModernSplashScreenProps { onComplete: () => void; }

function getAudioContext() {
  const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return AudioContextClass ? new AudioContextClass() : null;
}

function playFlipSound(context: AudioContext, index: number, destination: AudioNode) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "triangle";
  oscillator.frequency.setValueAtTime(180 + index * 55, context.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(72 + index * 18, context.currentTime + 0.2);
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.24);
  oscillator.connect(gain); gain.connect(destination); oscillator.start(); oscillator.stop(context.currentTime + 0.5);
}

function playMusicNote(context: AudioContext, destination: AudioNode, frequency: number, duration: number, type: OscillatorType, volume: number) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const now = context.currentTime;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(now);
  oscillator.stop(now + duration + 0.03);
}

const revealLetters = ["L", "J", "C", "C", "A"];
const scrambleChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const ModernSplashScreen = ({ onComplete }: ModernSplashScreenProps) => {
  const screenRef = useRef<HTMLDivElement>(null);
  const objectRef = useRef<SVGGElement>(null);
  const letterRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const progressRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const audioBusRef = useRef<GainNode | null>(null);
  const musicTimerRef = useRef<number | null>(null);
  const musicStepRef = useRef(0);
  const soundOnRef = useRef(false);
  const volumeRef = useRef(0.45);
  const [soundOn, setSoundOn] = useState(true);
  const [volume, setVolume] = useState(0.45);

  const ensureAudioBus = (context: AudioContext) => {
    if (!audioBusRef.current) {
      audioBusRef.current = context.createGain();
      audioBusRef.current.gain.value = volumeRef.current;
      audioBusRef.current.connect(context.destination);
    }
    return audioBusRef.current;
  };

  const playMusicStep = () => {
    const context = audioRef.current;
    const destination = audioBusRef.current;
    if (!context || !destination || context.state !== "running" || !soundOnRef.current) return;

    const progression = [220, 277.18, 329.63, 369.99, 440, 369.99, 329.63, 277.18];
    const note = progression[musicStepRef.current % progression.length];
    playMusicNote(context, destination, note, 0.32, "triangle", 0.045);
    if (musicStepRef.current % 2 === 0) {
      playMusicNote(context, destination, note / 2, 0.48, "sine", 0.028);
    }
    if (musicStepRef.current % 4 === 0) {
      playMusicNote(context, destination, note * 2, 0.12, "square", 0.012);
    }
    musicStepRef.current += 1;
  };

  const startMusic = (context: AudioContext) => {
    ensureAudioBus(context);
    if (musicTimerRef.current !== null) return;
    playMusicStep();
    musicTimerRef.current = window.setInterval(playMusicStep, 360);
  };

  const startSound = () => {
    try {
      if (!audioRef.current) audioRef.current = getAudioContext();
      if (!audioRef.current) return;
      const context = audioRef.current;
      ensureAudioBus(context);
      soundOnRef.current = true;
      setSoundOn(true);
      if (context.state === "suspended") {
        void context.resume().then(() => startMusic(context)).catch(() => undefined);
      } else {
        startMusic(context);
      }
    } catch { soundOnRef.current = false; setSoundOn(false); }
  };

  const toggleSound = () => {
    if (soundOn) {
      soundOnRef.current = false;
      setSoundOn(false);
      if (audioBusRef.current) audioBusRef.current.gain.setTargetAtTime(0, audioRef.current?.currentTime || 0, 0.03);
      return;
    }
    startSound();
  };

  const changeVolume = (nextVolume: number) => {
    volumeRef.current = nextVolume;
    setVolume(nextVolume);
    if (audioBusRef.current && soundOnRef.current) {
      audioBusRef.current.gain.setTargetAtTime(nextVolume, audioRef.current?.currentTime || 0, 0.03);
    }
  };

  useEffect(() => {
    const screen = screenRef.current;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onComplete();
    };
    // Keep a failed animation or a slow device from blocking the app.
    const fallbackTimer = window.setTimeout(finish, 12000);
    startSound();
    const timeline = gsap.timeline({ onComplete: () => window.setTimeout(finish, 260) });
    const randomChar = () => scrambleChars[Math.floor(Math.random() * scrambleChars.length)];
    timeline.fromTo(screen, { opacity: 0 }, { opacity: 1, duration: 0.45, ease: "power2.out" });
    timeline.fromTo(".launch-kicker, .launch-subtitle", { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.7, stagger: 0.08, ease: "power3.out" }, "-=0.1");
    timeline.fromTo(objectRef.current, { opacity: 0, scale: 0.72, rotation: -12 }, { opacity: 1, scale: 1, rotation: 0, duration: 1.15, ease: "expo.out" }, "-=0.55");
    timeline.fromTo(".launch-orbit", { opacity: 0, scale: 0.72 }, { opacity: 1, scale: 1, duration: 1.2, stagger: 0.1, ease: "power3.out" }, "-=0.9");
    gsap.set(letterRefs.current, { opacity: 0, rotationY: -90, y: 12, transformOrigin: "center center -80" });
    letterRefs.current.forEach((letter, index) => {
      if (!letter) return;
      timeline.to(letter, {
        opacity: 1,
        rotationY: 0,
        y: 0,
        duration: 0.68,
        ease: "back.out(1.5)",
        onStart: () => { if (audioRef.current && audioBusRef.current && soundOnRef.current) playFlipSound(audioRef.current, index, audioBusRef.current); },
        onUpdate: function () {
          if (this.progress() < 0.72) letter.textContent = randomChar();
          else letter.textContent = revealLetters[index];
        },
        onComplete: () => { letter.textContent = revealLetters[index]; },
      }, index === 0 ? "-=0.6" : "+=0.16");
    });
    timeline.fromTo(progressRef.current, { width: "0%" }, { width: "100%", duration: 2.8, ease: "power1.inOut" }, "-=0.4");
    timeline.to(".launch-content", { opacity: 0, y: -12, duration: 0.35, ease: "power2.in" }, "+=0.12");
    timeline.to(screen, { opacity: 0, duration: 0.4, ease: "power2.in" });
    return () => {
      window.clearTimeout(fallbackTimer);
      timeline.kill();
      if (musicTimerRef.current !== null) window.clearInterval(musicTimerRef.current);
      musicTimerRef.current = null;
      if (audioRef.current) void audioRef.current.close();
    };
  }, [onComplete]);

  return (
    <div ref={screenRef} className="launch-screen" onPointerDown={() => { if (soundOnRef.current) startSound(); }}>
      <svg className="launch-bg" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id="launch-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="#eef2f5" strokeOpacity=".07" /></pattern>
          <radialGradient id="launch-light"><stop stopColor="#78d7ff" stopOpacity=".22" /><stop offset="1" stopColor="#78d7ff" stopOpacity="0" /></radialGradient>
          <linearGradient id="launch-line" x1="0" x2="1"><stop stopColor="#ff725e" stopOpacity="0" /><stop offset=".5" stopColor="#78d7ff" stopOpacity=".85" /><stop offset="1" stopColor="#c9f26d" stopOpacity="0" /></linearGradient>
        </defs>
        <rect width="1440" height="900" fill="url(#launch-grid)" /><circle cx="1050" cy="220" r="330" fill="url(#launch-light)" />
        <path d="M-80 730C250 530 330 840 690 570S1130 350 1530 520" fill="none" stroke="url(#launch-line)" strokeWidth="1" /><path d="M-80 770C250 570 350 870 720 610S1160 390 1530 560" fill="none" stroke="url(#launch-line)" strokeOpacity=".35" />
      </svg>
      <div className="launch-audio-controls" onPointerDown={event => event.stopPropagation()}>
        <button className="launch-sound" onClick={toggleSound} title={soundOn ? "Mute launch music" : "Enable launch music"} aria-label={soundOn ? "Mute launch music" : "Enable launch music"}>{soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}<span>{soundOn ? "music on" : "music off"}</span></button>
        <label className="launch-volume" title="Loading music volume">
          <span className="sr-only">Loading music volume</span>
          <input type="range" min="0" max="1" step="0.01" value={volume} onChange={event => { startSound(); changeVolume(Number(event.target.value)); }} aria-label="Loading music volume" />
        </label>
      </div>
      <div className="launch-content">
        <div className="launch-kicker"><span /> WELCOME <span /></div>
        <div className="launch-art" aria-hidden="true">
          <svg className="launch-orbit orbit-a" viewBox="0 0 520 360"><ellipse cx="260" cy="180" rx="228" ry="74" /><ellipse cx="260" cy="180" rx="228" ry="74" transform="rotate(60 260 180)" /><ellipse cx="260" cy="180" rx="228" ry="74" transform="rotate(-60 260 180)" /></svg>
          <svg className="launch-orbit orbit-b" viewBox="0 0 520 360"><ellipse cx="260" cy="180" rx="190" ry="52" /><ellipse cx="260" cy="180" rx="190" ry="52" transform="rotate(90 260 180)" /></svg>
          <svg className="launch-object" viewBox="0 0 480 360">
            <defs><filter id="object-shadow"><feGaussianBlur stdDeviation="15" /></filter></defs>
            <ellipse cx="240" cy="306" rx="118" ry="16" fill="#05030f" opacity=".55" filter="url(#object-shadow)" />
            <g ref={objectRef}><image href="/ljcca-logo.png" x="120" y="40" width="240" height="240" preserveAspectRatio="xMidYMid meet" /></g>
          </svg>
        </div>
        <h1 className="launch-title" aria-label="LJCCA">{revealLetters.map((letter, index) => <span key={`${letter}-${index}`} ref={(element) => { letterRefs.current[index] = element; }} className={index < 2 ? "launch-letter-red" : "launch-letter-white"}>{scrambleChars[index * 7]}</span>)}</h1><p className="launch-subtitle">Smart Timetable &amp; Attendance</p><div className="launch-progress"><div ref={progressRef} /></div><div className="launch-meta"><span>BUILD 03.01</span><span>PREPARING WORKSPACE</span><span>READY</span></div>
      </div>
    </div>
  );
};

export default ModernSplashScreen;
