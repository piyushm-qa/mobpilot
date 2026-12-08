"use client";

import type MatterJs from "matter-js";
import { useEffect } from "react";

type Matter = typeof MatterJs;
type Geom = { W: number; H: number; c: number; p: number; sideY: number; tipY: number };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeIO = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const f1 = (n: number) => n.toFixed(1);

/**
 * The hero panel's bottom notch: a hill at rest, a funnel once you scroll past it (clip-path), and
 * the tool chips falling into it with matter-js. matter-js loads only when the chips first fall.
 * Nothing moves with reduced motion.
 */
export function Funnel() {
  useEffect(() => {
    const panel = document.getElementById("funnel-panel");
    const zone = document.getElementById("tags-zone");
    if (!panel || !zone) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const supportsPath = CSS.supports?.("clip-path", 'path("M0 0 H1 V1 Z")');
    const tags = [...zone.querySelectorAll<HTMLElement>(".tag")];
    let M: Matter | null = null, loading = false, gone = false;
    let engine: MatterJs.Engine | null = null, floors: MatterJs.Body[] = [], bodies: { el: HTMLElement; b: MatterJs.Body; base: { x: number; y: number } }[] = [];
    let active = false, looping = false, lastT = 0, scrollDown = true, lastY = window.scrollY, lastKey = "", pending = false;
    const timers: number[] = [];

    const geom = (): Geom | null => {
      const r = panel.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const c = window.innerWidth < 720 ? 56 : 96;
      const p = clamp((window.innerHeight * 0.95 - r.bottom) / (window.innerHeight * 0.45), 0, 1);
      const e = easeIO(p);
      return { W: r.width, H: r.height, c, p, sideY: r.height - c * e, tipY: r.height - c + c * e };
    };
    const toward = (a: { x: number; y: number }, b: { x: number; y: number }, d: number) => {
      const dx = b.x - a.x, dy = b.y - a.y, k = Math.min(d / (Math.hypot(dx, dy) || 1), 0.5);
      return { x: a.x + dx * k, y: a.y + dy * k };
    };
    const notchPath = ({ W, sideY, tipY }: Geom) => {
      const R = parseFloat(getComputedStyle(panel).getPropertyValue("--radius-panel")) || 28;
      const tip = { x: W / 2, y: tipY }, bl = { x: 0, y: sideY }, br = { x: W, y: sideY };
      const p1 = toward(br, tip, R), p2 = toward(tip, br, 26), p3 = toward(tip, bl, 26), p4 = toward(bl, tip, R);
      return `M0 0 H${f1(W)} V${f1(sideY - R)} Q${f1(W)} ${f1(sideY)} ${f1(p1.x)} ${f1(p1.y)} L${f1(p2.x)} ${f1(p2.y)} Q${f1(tip.x)} ${f1(tip.y)} ${f1(p3.x)} ${f1(p3.y)} L${f1(p4.x)} ${f1(p4.y)} Q0 ${f1(sideY)} 0 ${f1(sideY - R)} Z`;
    };
    const drawNotch = () => {
      const g = geom();
      if (!g || !supportsPath) return g;
      const key = `${f1(g.sideY)}|${f1(g.tipY)}|${g.W}`;
      if (key !== lastKey) { panel.style.clipPath = `path("${notchPath(g)}")`; lastKey = key; }
      return g;
    };

    const quad = (x1: number, y1: number, x2: number, y2: number, T: number) => [{ x: x1, y: y1 }, { x: x2, y: y2 }, { x: x2, y: y2 + T }, { x: x1, y: y1 + T }];
    const place = (b: MatterJs.Body, verts: { x: number; y: number }[]) => {
      M!.Body.setAngle(b, 0); M!.Body.setVertices(b, verts); M!.Body.setPosition(b, M!.Vertices.centre(verts));
    };
    const setFloor = (g: Geom) => {
      if (!floors.length) return;
      const off = zone.offsetTop + 40, T = 240, W = g.W, s = g.sideY - off, t = g.tipY - off, H = g.H - off;
      place(floors[0], quad(-30, s, W / 2, t, T)); place(floors[1], quad(W / 2, t, W + 30, s, T));
      place(floors[2], [{ x: -T, y: -600 }, { x: 0, y: -600 }, { x: 0, y: H }, { x: -T, y: H }]);
      place(floors[3], [{ x: W, y: -600 }, { x: W + T, y: -600 }, { x: W + T, y: H }, { x: W, y: H }]);
    };
    const loop = () => {
      if (looping || !active || !M || !engine) return;
      looping = true; lastT = 0; let still = 0;
      const step = (t: number) => {
        if (!active || !M || !engine) { looping = false; return; }
        const dt = Math.min(32, lastT ? Math.max(1, t - lastT) : 16); lastT = t;
        const g = geom(); if (g) setFloor(g);
        for (let left = dt; left > 0.5; left -= 16) {
          M.Engine.update(engine, Math.min(16, left));
          bodies.forEach(({ b }) => { if (Math.abs(b.angle) > 0.55) { M!.Body.setAngle(b, Math.sign(b.angle) * 0.55); M!.Body.setAngularVelocity(b, b.angularVelocity * -0.3); } });
        }
        bodies.forEach(({ el, b, base }) => { el.style.transform = `translate(${f1(b.position.x - base.x)}px, ${f1(b.position.y - base.y)}px) rotate(${b.angle.toFixed(3)}rad)`; });
        still = bodies.some(({ b }) => b.speed > 0.05 || Math.abs(b.angularSpeed) > 0.002) ? 0 : still + 1;
        if (still < 30) requestAnimationFrame(step); else looping = false;
      };
      requestAnimationFrame(step);
    };
    const start = (g: Geom) => {
      if (!M || active) return;
      active = true; engine = M.Engine.create(); engine.gravity.y = 2.2;
      floors = [0, 1, 2, 3].map(() => M!.Bodies.rectangle(0, 0, 10, 10, { isStatic: true, friction: 0.6 }));
      M.Composite.add(engine.world, floors); setFloor(g);
      bodies = tags.filter((el) => el.offsetParent).map((el) => {
        el.classList.remove("returning");
        const w = el.offsetWidth, h = el.offsetHeight, cx = el.offsetLeft + w / 2, cy = el.offsetTop + h / 2;
        const b = M!.Bodies.rectangle(cx, cy + (parseFloat(el.style.getPropertyValue("--y")) || 0), w, h, { chamfer: { radius: h / 2 }, restitution: 0.15, friction: 0.35, frictionStatic: 0.3, frictionAir: 0.05 });
        M!.Body.setInertia(b, b.inertia * 5);
        M!.Body.setAngle(b, ((parseFloat(el.style.getPropertyValue("--r")) || 0) * Math.PI) / 180);
        M!.Body.setVelocity(b, { x: (Math.random() - 0.5) * 5, y: -(2 + Math.random() * 5) });
        M!.Body.setAngularVelocity(b, (Math.random() - 0.5) * 0.06);
        M!.Composite.add(engine!.world, b);
        return { el, b, base: { x: cx, y: cy } };
      });
      loop();
    };
    const reset = () => {
      if (!active || !M) return;
      active = false;
      if (engine) { M.Composite.clear(engine.world, false); M.Engine.clear(engine); }
      bodies.forEach(({ el }) => { el.classList.add("returning"); el.style.transform = ""; });
      timers.push(window.setTimeout(() => tags.forEach((el) => el.classList.remove("returning")), 700));
      bodies = []; floors = []; engine = null;
    };
    const physicsTick = (g: Geom | null) => {
      if (!g || reduced) return;
      const dy = window.scrollY - lastY; if (Math.abs(dy) > 2) scrollDown = dy > 0; lastY = window.scrollY;
      if (!active && scrollDown && g.p >= 0.4) {
        if (M) start(g);
        else if (!loading) { loading = true; void import("matter-js").then((mod) => { if (gone) return; M = (mod.default ?? mod) as Matter; const now = geom(); if (now && now.p >= 0.4) start(now); }); }
      } else if (active && g.p < 0.08) reset();
      else if (active) loop();
    };
    const onScroll = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; physicsTick(drawNotch()); }); } };
    const onResize = () => { lastKey = ""; if (active) reset(); onScroll(); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    drawNotch(); onScroll();
    return () => {
      gone = true; active = false;
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      timers.forEach((t) => window.clearTimeout(t));
      if (M && engine) { M.Composite.clear(engine.world, false); M.Engine.clear(engine); }
    };
  }, []);
  return null;
}
