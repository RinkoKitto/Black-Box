import { lazy, memo, Suspense, useEffect, useState } from "react";
import { kvGet } from "@/lib/kv-db";
import { onAppEvent } from "@/lib/core/event-bus";
import type { DesktopIconId } from "@/lib/desktop-config";
import { useMusicControlsOptional } from "@/lib/music-context";

const MusicPlayer = lazy(() => import("@/components/music/music-player"));
const MusicFloat = lazy(() => import("@/components/music/music-float"));

export const MusicShellOverlays = memo(function MusicShellOverlays({
  activeApp,
}: { activeApp: DesktopIconId | null }) {
  const musicPlayer = useMusicControlsOptional();
  const close = musicPlayer?.closeFullPlayer;
  const [css, setCss] = useState(() => typeof window !== "undefined" ? kvGet("music-custom-css") || "" : "");
  useEffect(() => onAppEvent("collapse-app-overlays", () => close?.()), [close]);
  useEffect(() => {
    const update = (event: Event) => setCss((event as CustomEvent).detail ?? "");
    window.addEventListener("music-css-change", update);
    return () => window.removeEventListener("music-css-change", update);
  }, []);

  return (
    <>
      {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
      {musicPlayer?.showFullPlayer && musicPlayer.currentTrack && <Suspense fallback={null}><MusicPlayer /></Suspense>}
      {/* 没在放歌时 MusicFloat 只 return null，挂上去等于白下载一个 chunk */}
      {musicPlayer?.currentTrack ? (
        <Suspense fallback={null}><MusicFloat hidden={activeApp === "music" || musicPlayer?.showFullPlayer} /></Suspense>
      ) : null}
    </>
  );
});
