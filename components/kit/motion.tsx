"use client";
// Copied from Marketerp/files/app/landing/motion.tsx by scripts/sync-kit.mjs. Do not edit; change the source and re-run npm run kit:sync.

import { useEffect, useRef } from "react";
import type { mountScene } from "./scene";

export function Motion() {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = layer.current!;
    const page = root.parentElement!;
    const hero = page.querySelector<HTMLElement>(".cover")!;
    const lower = page.querySelector<HTMLElement>(".library")!;
    const [canvas, grid] = root.querySelectorAll("canvas");
    const ctx = grid.getContext("2d")!;
    const cursor = root.querySelector<HTMLElement>(".hold")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let scene: ReturnType<typeof mountScene>;
    let active = true, held = false, id = 0, last = 0, x = -400, y = -400;
    const tiles = new Map<string, {x:number; y:number; start:number}>();
    const trail: {x:number; y:number; start:number}[] = [];
    let w = 0, h = 0, cell = 0;
    function size() {
      const ratio = Math.min(devicePixelRatio,2);
      w = root.clientWidth;
      h = root.clientHeight;
      cell = Math.min(74, Math.max(44, Math.round(w/20)));
      grid.width = w*ratio;
      grid.height = h*ratio;
      ctx.setTransform(ratio,0,0,ratio,0,0);
      root.style.setProperty("--cell",cell+"px");
      tiles.clear();
    }
    function move(e:PointerEvent){
      x=e.clientX; y=e.clientY;
      const over = e.target instanceof Element && !!e.target.closest(".cover,.library") && !e.target.closest("a,button");
      cursor.hidden = !over || reduced.matches || e.pointerType !== "mouse" || !hero.contains(e.target as Node);
      if (!over || reduced.matches) return;
      cursor.style.transform = `translate3d(${x}px,${y}px,0)`;
      const now = performance.now();
      const tx = Math.floor(x/cell)*cell+cell/2, ty = Math.floor(y/cell)*cell+cell/2;
      tiles.set(tx+","+ty,{x:tx,y:ty,start:now});
      const prev = trail.at(-1);
      if (!prev || Math.hypot(x-prev.x,y-prev.y)>14) trail.push({x,y,start:now});
    }
    function press(e:PointerEvent){
      if (e.button || e.pointerType === "touch" || reduced.matches || (e.target as Element).closest("a,button")) return;
      held=true;
      page.dataset.held="true";
    }
    function release(){held=false;delete page.dataset.held;}
    function leave(){cursor.hidden=true;release();}
    function paint(now:number, globe:boolean){
      ctx.clearRect(0,0,w,h);
      for (const [key,t] of tiles){
        const age = (now-t.start)/1100;
        if (age>1) {tiles.delete(key);continue;}
        const r = cell*.23*Math.min(1,age*10+.1,(1-age)*3);
        ctx.fillStyle = "rgba(255,53,143," + (.83*(1-age*age)) + ")";
        ctx.beginPath();
        ctx.roundRect(t.x-r,t.y-r,2*r,2*r,6);
        ctx.fill();
      }
      while(trail[0] && now-trail[0].start>530) trail.shift();
      if (!globe) return;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.shadowColor="#ff119c";
      ctx.shadowBlur=14;
      for(const t of trail.slice(-26)) {
        const v=1-(now-t.start)/530;
        const r=21*v;
        ctx.fillStyle = "rgba(255,207,246,"+v+")";
        ctx.beginPath();
        ctx.moveTo(t.x,t.y-r);
        ctx.lineTo(t.x+r*.6,t.y);
        ctx.lineTo(t.x,t.y+r);
        ctx.lineTo(t.x-r*.6,t.y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    function frame(now:number){
      if (reduced.matches) return;
      id = requestAnimationFrame(frame);
      if (now-last < 16 || document.hidden) return;
      last=now;
      const boundary=lower.getBoundingClientRect().top;
      const globe=boundary<h;
      const visible=globe || hero.getBoundingClientRect().bottom>0;
      if (!visible) return;
      if (root.classList.contains("globe") !== globe) root.classList.toggle("globe",globe);
      const progress=globe ? Math.min(1,Math.max(0,-boundary/h)) : Math.min(.58,scrollY/h*.7);
      scene?.draw(now,globe, x<0?0:x/w*2-1,y<0?0:1-y/h*2,progress,held);
      paint(now,globe);
    }
    function load(){
      if (!reduced.matches && !scene) import("./scene").then(module=>{
        if(active && !scene) scene=module.mountScene(canvas);
      }).catch(()=>{canvas.hidden=true;});
      cancelAnimationFrame(id);
      if (reduced.matches) leave();
      else id = requestAnimationFrame(frame);
    }
    size(); load();
    window.addEventListener("resize",size);
    window.addEventListener("pointermove",move);
    window.addEventListener("pointerup",release);
    window.addEventListener("pointercancel",release);
    window.addEventListener("blur",leave);
    window.addEventListener("scroll",leave);
    hero.addEventListener("pointerdown",press);
    reduced.addEventListener("change",load);
    return ()=>{
      active=false;
      cancelAnimationFrame(id);
      scene?.destroy();
      window.removeEventListener("resize",size);
      window.removeEventListener("pointermove",move);
      window.removeEventListener("pointerup",release);
      window.removeEventListener("pointercancel",release);
      window.removeEventListener("blur",leave);
      window.removeEventListener("scroll",leave);
      hero.removeEventListener("pointerdown",press);
      reduced.removeEventListener("change",load);
    };
  },[]);
  return (
    <div className="motion" ref={layer} aria-hidden>
      <canvas className="scene" />
      <canvas className="grid" />
      <div className="hold" hidden><span>Click and hold</span></div>
    </div>
  );
}
