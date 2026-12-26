import { useEffect, useRef, useState } from "react";
import { VideoOff } from "lucide-react";

type Point = { x: number; y: number };
export function FloatingCall({ avatar, name, video, stream, restore }: {
    avatar?: string; name: string; video: boolean; stream: MediaStream | null; restore: () => void;
}) {
    const ref = useRef<HTMLButtonElement>(null);
    const preview = useRef<HTMLVideoElement>(null);
    const drag = useRef<{ origin: Point; start: Point; moved: boolean } | null>(null);
    const [pos, setPos] = useState<Point | null>(null);
    function clamp(point: Point) {
        const el = ref.current!;
        const box = el.offsetParent as HTMLElement;
        return {
            x: Math.max(12, Math.min(point.x, box.clientWidth - el.offsetWidth - 12)),
            y: Math.max(50, Math.min(point.y, box.clientHeight - el.offsetHeight - 36)),
        };
    }
    useEffect(() => {
        const el = preview.current;
        if (!el) return;
        el.srcObject = stream;
        return () => { el.srcObject = null; };
    }, [stream]);
    useEffect(() => {
        const fit = () => {
            const el = ref.current;
            if (el?.offsetParent) setPos(clamp({ x: el.offsetLeft, y: el.offsetTop }));
        };
        fit();
        window.addEventListener("resize", fit);
        return () => window.removeEventListener("resize", fit);
    }, []);
    return (
        <button ref={ref} type="button" aria-label="返回通话" title="拖动或点按返回通话"
            className={"absolute z-[1500] touch-none select-none bg-slate-800 text-white shadow-xl border-2 border-white/80 " +
                (video ? "w-24 h-36 rounded-2xl overflow-hidden" : "w-14 h-14 rounded-full")}
            style={pos ? { left: pos.x, top: pos.y } : { right: 16, top: 100 }}
            onPointerDown={e => {
                e.stopPropagation();
                const el = e.currentTarget;
                el.setPointerCapture(e.pointerId);
                drag.current = { origin: { x: el.offsetLeft, y: el.offsetTop }, start: { x: e.clientX, y: e.clientY }, moved: false };
            }}
            onPointerMove={e => {
                const d = drag.current;
                if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const dx = e.clientX - d.start.x, dy = e.clientY - d.start.y;
                if (!d.moved && Math.hypot(dx, dy) < 5) return;
                d.moved = true;
                const scale = e.currentTarget.getBoundingClientRect().width / e.currentTarget.offsetWidth;
                setPos(clamp({ x: d.origin.x + dx / scale, y: d.origin.y + dy / scale }));
            }}
            onPointerCancel={() => { drag.current = null; }}
            onClick={e => { e.stopPropagation(); if (!drag.current?.moved || e.detail === 0) restore(); }}>
            {video ? stream
                ? <video ref={preview} autoPlay muted playsInline className="pointer-events-none w-full h-full object-cover scale-x-[-1]" />
                : <span className="flex flex-col items-center gap-2 text-xs"><VideoOff size={18} />镜头已关</span>
                : <>
                    <span className="absolute inset-1 rounded-full bg-sky-300/55 motion-safe:animate-ping" />
                    {avatar ? <img src={avatar} draggable={false} alt="" className="relative rounded-full w-full h-full object-cover" />
                        : <span className="relative">{name.slice(0, 1)}</span>}
                </>}
        </button>
    );
}
