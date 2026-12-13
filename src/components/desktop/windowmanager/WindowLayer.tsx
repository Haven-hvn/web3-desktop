import { useDesktop } from "../../../context/DesktopContext";
import { WindowFrame } from "./WindowFrame";

export function WindowLayer() {
  const { windowManager } = useDesktop();
  return (
    <>
      {/* Minimized windows stay mounted (hidden by WindowFrame) so iframes keep
          playing music / holding game + scroll state — minimize is not close. */}
      {windowManager.windows.map((win) => (
        <WindowFrame key={win.id} window={win} />
      ))}
    </>
  );
}
