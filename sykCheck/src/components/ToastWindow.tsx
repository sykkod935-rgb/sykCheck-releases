/**
 * หน้าต่างแจ้งเตือนสถานะขนาดเล็กแบบคลิกทะลุได้ (แสดงอยู่กลางล่างจอทุกความละเอียด)
 * แจ้งเมื่อเริ่มเปิดแอป ("sykCheck Started") หรือเมื่อตรวจพบเกม PoE 2 ("PoE2 Connected") แล้วค่อยๆ จางหายไปเอง
 */
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface ToastPayload {
  title: string;
  subtitle: string;
  kind: "ready" | "linked";
}

export function ToastWindow() {
  const [payload, setPayload] = useState<ToastPayload | null>(null);
  const [phase, setPhase] = useState<"hidden" | "visible" | "fading">("hidden");
  const fadeTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimers = () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void listen<ToastPayload>("sykcheck:toast", (event) => {
      if (disposed || !event.payload) return;
      clearTimers();
      setPayload(event.payload);
      setPhase("visible");

      fadeTimerRef.current = window.setTimeout(() => {
        setPhase("fading");
      }, 3000);

      hideTimerRef.current = window.setTimeout(() => {
        setPhase("hidden");
        void invoke("hide_toast_window").catch(() => {});
      }, 3650);
    }).then((u) => {
      if (disposed) {
        u();
      } else {
        unlisten = u;
        // Signal Rust that listener is ready so initial startup / PoE2-linked toast fires reliably
        void invoke("toast_window_ready").catch(() => {});
      }
    });

    return () => {
      disposed = true;
      clearTimers();
      unlisten?.();
    };
  }, []);

  if (!payload || phase === "hidden") {
    return null;
  }

  return (
    <div className="toast-window-root">
      <div
        className={`toast-card toast-${payload.kind} ${
          phase === "fading" ? "toast-fading" : "toast-visible"
        }`}
      >
        <img
          src="/app-icon.png"
          alt="sykCheck"
          className="toast-app-icon"
        />
        <div className="toast-text">
          <div className="toast-title">{payload.title}</div>
          {payload.subtitle && (
            <div className="toast-subtitle">{payload.subtitle}</div>
          )}
        </div>
      </div>
    </div>
  );
}
