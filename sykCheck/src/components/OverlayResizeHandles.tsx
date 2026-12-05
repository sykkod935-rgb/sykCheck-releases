import { startResize } from "../services/settingsStore";

export function OverlayResizeHandles() {
  return (
    <>
      <div className="resize-edge resize-n" onMouseDown={startResize("North")} />
      <div className="resize-edge resize-s" onMouseDown={startResize("South")} />
      <div className="resize-edge resize-e" onMouseDown={startResize("East")} />
      <div className="resize-edge resize-w" onMouseDown={startResize("West")} />
      <div className="resize-corner resize-nw" onMouseDown={startResize("NorthWest")} />
      <div className="resize-corner resize-ne" onMouseDown={startResize("NorthEast")} />
      <div className="resize-corner resize-sw" onMouseDown={startResize("SouthWest")} />
      <div className="resize-corner resize-se" onMouseDown={startResize("SouthEast")} />
    </>
  );
}
