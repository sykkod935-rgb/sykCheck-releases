/**
 * หน้าต่างลิ้นชักปรับค่า Min / Max ของแต่ละ Mod (ลอยติดด้านซ้ายของหน้าต่าง Price Check)
 * - เปิดอัตโนมัติทันทีที่เช็กราคาไอเทมที่มี Mod ตัวเลข และเรียงช่อง [ min ] [ max ] ตรงบรรทัด 1:1 กับหน้าต่างหลัก
 * - มีปุ่มลูกศร (▶ / ◀) อยู่ด้านขวาสำหรับเลื่อนปิดเข้า/เลื่อนเปิดออก (ตอนปิดจะหดเหลือเฉพาะปุ่มลูกศรเพื่อไม่บังเกม)
 * - รองรับพิมพ์เลข, เลื่อนลูกกลิ้งเมาส์ (±1 / Shift ±5 / Alt ±0.1) และกด Enter เพื่อค้นหาตลาดทันที
 */
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { stepNumericByWheel } from "../services/modHelpers";

export interface AlignedModBoundRow {
  id: string;
  cleanText: string;
  min: string;
  max: string;
  rollValue: number;
  enabled: boolean;
  /** Vertical offset (CSS px) relative to the top of the canvas, matching the mod row in `main`. */
  y: number;
  /** Rendered height (CSS px) of the matching mod row in `main`. */
  h: number;
}

export interface ModBoundsPayload {
  itemKey: string;
  canvasHeight: number;
  anchorTopOffset: number;
  targetHeight: number;
  rows: AlignedModBoundRow[];
}

export const MOD_BOUNDS_EXPANDED_WIDTH_CSS = 132;
export const MOD_BOUNDS_COLLAPSED_WIDTH_CSS = 22;
const SLIDE_MS = 220;

export function ModBoundsWindow() {
  const [payload, setPayload] = useState<ModBoundsPayload | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [windowCompact, setWindowCompact] = useState(false);
  const lastItemKeyRef = useRef<string>("");
  const collapseTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);

  const clearAnimTimers = () => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
  };

  useEffect(() => {
    let disposed = false;
    const cleanups: Array<() => void> = [];

    void listen<ModBoundsPayload>("sykcheck:mod-bounds-data", (event) => {
      if (disposed || !event.payload) return;
      const next = event.payload;
      if (next.itemKey !== lastItemKeyRef.current) {
        lastItemKeyRef.current = next.itemKey;
        clearAnimTimers();
        setWindowCompact(false);
        // Trigger smooth slide-out on fresh item capture
        setExpanded(false);
        openRafRef.current = window.requestAnimationFrame(() => {
          openRafRef.current = window.requestAnimationFrame(() => {
            if (!disposed) setExpanded(true);
          });
        });
      }
      setPayload(next);
    }).then((fn) => {
      if (disposed) fn();
      else cleanups.push(fn);
    });

    void listen("sykcheck:mod-bounds-hidden", () => {
      if (disposed) return;
      clearAnimTimers();
      lastItemKeyRef.current = "";
      setPayload(null);
      setExpanded(true);
      setWindowCompact(false);
      void invoke("set_typing_in_input", { typing: false }).catch(() => {});
    }).then((fn) => {
      if (disposed) fn();
      else cleanups.push(fn);
    });

    return () => {
      disposed = true;
      clearAnimTimers();
      cleanups.forEach((fn) => fn());
      void invoke("set_typing_in_input", { typing: false }).catch(() => {});
    };
  }, []);

  const handleToggleDrawer = () => {
    if (!payload) return;
    clearAnimTimers();
    const dpr = window.devicePixelRatio || 1;

    if (expanded) {
      // Slide drawer IN (to the right, toward Price Check), then shrink window to just the arrow tab
      setExpanded(false);
      void invoke("set_typing_in_input", { typing: false }).catch(() => {});
      collapseTimerRef.current = window.setTimeout(() => {
        setWindowCompact(true);
        void invoke("set_mod_bounds_width", {
          targetWidth: Math.round(MOD_BOUNDS_COLLAPSED_WIDTH_CSS * dpr),
          anchorTopOffset: payload.anchorTopOffset,
          targetHeight: payload.targetHeight,
        }).catch(() => {});
      }, SLIDE_MS + 15);
    } else {
      // Expand window first, then slide drawer OUT (to the left) on next animation frame
      setWindowCompact(false);
      void invoke("set_mod_bounds_width", {
        targetWidth: Math.round(MOD_BOUNDS_EXPANDED_WIDTH_CSS * dpr),
        anchorTopOffset: payload.anchorTopOffset,
        targetHeight: payload.targetHeight,
      }).catch(() => {});
      openRafRef.current = window.requestAnimationFrame(() => {
        openRafRef.current = window.requestAnimationFrame(() => {
          setExpanded(true);
        });
      });
    }
  };

  const sendBoundUpdate = (
    modId: string,
    bound: "min" | "max",
    value: string,
  ) => {
    setPayload((prev) =>
      prev
        ? {
            ...prev,
            rows: prev.rows.map((r) =>
              r.id === modId ? { ...r, [bound]: value, enabled: true } : r,
            ),
          }
        : prev,
    );
    void invoke("broadcast_event", {
      event: "poe2:mod-bound-update",
      payload: { modId, bound, value },
    }).catch(() => {});
  };

  const sendSearch = () => {
    void invoke("broadcast_event", {
      event: "poe2:mod-bounds-search",
      payload: {},
    }).catch(() => {});
  };

  const rows = payload?.rows ?? [];
  const canvasHeight = Math.max(payload?.canvasHeight ?? 48, 36);

  return (
    <div
      className={`mod-bounds-shell ${windowCompact ? "is-window-compact" : ""}`}
    >
      <div className="mod-bounds-layout">
        {!windowCompact && (
          <div className="mod-bounds-viewport">
            <div
              className={`mod-bounds-strip mod-bounds-drawer ${
                expanded ? "is-open" : "is-closed"
              }`}
            >
              <div
                className="mod-bounds-topbar"
                onMouseDown={(e) => {
                  if ((e.target as HTMLElement).closest("button")) return;
                  void invoke("start_overlay_drag", {
                    label: "mod_bounds",
                  }).catch(() => {});
                }}
              >
                <span className="mod-bounds-mini-lbl">MIN / MAX</span>
              </div>

              <div
                className="mod-bounds-canvas"
                style={{ height: `${canvasHeight}px` }}
              >
                {rows.map((row) => (
                  <div
                    key={row.id}
                    className={`mod-bounds-aligned-row ${row.enabled ? "is-active" : ""}`}
                    style={{
                      top: `${row.y}px`,
                      height: `${Math.max(row.h, 20)}px`,
                    }}
                    title={row.cleanText}
                  >
                    <input
                      type="number"
                      className="mod-bounds-box"
                      placeholder="min"
                      value={row.min}
                      title={`${row.cleanText} • Min (Scroll ±1 | Shift ±5 | Alt ±0.1)`}
                      onFocus={() =>
                        void invoke("set_typing_in_input", {
                          typing: true,
                        }).catch(() => {})
                      }
                      onBlur={() =>
                        void invoke("set_typing_in_input", {
                          typing: false,
                        }).catch(() => {})
                      }
                      onWheel={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        const next = stepNumericByWheel(
                          row.min,
                          row.rollValue,
                          e.deltaY,
                          { shiftKey: e.shiftKey, altKey: e.altKey },
                        );
                        sendBoundUpdate(row.id, "min", next);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          sendSearch();
                        }
                      }}
                      onChange={(e) =>
                        sendBoundUpdate(row.id, "min", e.target.value)
                      }
                    />
                    <input
                      type="number"
                      className="mod-bounds-box mod-bounds-box-max"
                      placeholder="max"
                      value={row.max}
                      title={`${row.cleanText} • Max (Scroll ±1 | Shift ±5 | Alt ±0.1)`}
                      onFocus={() =>
                        void invoke("set_typing_in_input", {
                          typing: true,
                        }).catch(() => {})
                      }
                      onBlur={() =>
                        void invoke("set_typing_in_input", {
                          typing: false,
                        }).catch(() => {})
                      }
                      onWheel={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        const next = stepNumericByWheel(
                          row.max,
                          row.rollValue,
                          e.deltaY,
                          { shiftKey: e.shiftKey, altKey: e.altKey },
                        );
                        sendBoundUpdate(row.id, "max", next);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          sendSearch();
                        }
                      }}
                      onChange={(e) =>
                        sendBoundUpdate(row.id, "max", e.target.value)
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Right-side external arrow tab (flush against left edge of Price Check) */}
        <button
          type="button"
          className={`mod-bounds-arrow-tab ${expanded ? "is-open" : "is-closed"}`}
          onClick={handleToggleDrawer}
          title={expanded ? "Slide Min/Max panel closed" : "Slide Min/Max panel open"}
          aria-label={expanded ? "Collapse Min/Max panel" : "Expand Min/Max panel"}
        >
          <span className="mod-bounds-arrow-glyph">{expanded ? "▶" : "◀"}</span>
        </button>
      </div>
    </div>
  );
}
