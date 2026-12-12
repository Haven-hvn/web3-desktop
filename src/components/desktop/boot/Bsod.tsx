import { useEffect } from "react";
import { useDesktop } from "../../../context/DesktopContext";

export function Bsod() {
  const { setPhase } = useDesktop();

  useEffect(() => {
    const onKey = () => setPhase("workspace");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPhase]);

  return (
    <div className="bsod" onClick={() => setPhase("workspace")}>
      <div className="bsod-header">Desktop 98</div>
      <p>Something went wrong in the retro corner.</p>
      <p>
        This old DOS screen can&apos;t reach your files — everything on this desktop lives in
        shared files, so there&apos;s nothing to boot here.
      </p>
      <p style={{ marginTop: 20 }}>
        * Press any key or click anywhere to return to your desktop.
      </p>
      <p>* Your files are unaffected.</p>
    </div>
  );
}
