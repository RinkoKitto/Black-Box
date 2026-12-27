import { lazy, memo, Suspense, useEffect } from "react";
import type { DesktopIconId } from "@/lib/desktop-config";
import { useMusicControlsOptional } from "@/lib/music-context";

const MusicPlayer = lazy(() => import("@/components/music/music-player"));
const MusicFloat = lazy(() => import("@/components/music/music-float"));

export type MusicOverlayController = {
  closeFullPlayer: () => void;
};

export const MusicShellOverlays = memo(function MusicShellOverlays({
  activeApp,
  onControllerChange,
}: {
  activeApp: DesktopIconId | null;
  onControllerChange: (controller: MusicOverlayController | null) => void;
}) {
  const musicPlayer = useMusicControlsOptional();

  useEffect(() => {
    onControllerChange(musicPlayer ? { closeFullPlayer: musicPlayer.closeFullPlayer } : null);
  }, [musicPlayer?.closeFullPlayer, onControllerChange]);

  return (
    <>
      {musicPlayer?.showFullPlayer && musicPlayer.currentTrack && <Suspense fallback={null}><MusicPlayer /></Suspense>}
      {/* 没在放歌时 MusicFloat 只 return null，挂上去等于白下载一个 chunk */}
      {musicPlayer?.currentTrack ? (
        <Suspense fallback={null}><MusicFloat hidden={activeApp === "music" || musicPlayer?.showFullPlayer} /></Suspense>
      ) : null}
    </>
  );
});
