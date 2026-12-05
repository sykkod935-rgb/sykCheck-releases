/**
 * แถบหัวด้านบนของหน้าต่าง Price Check
 * แสดงโลโก้ sykCheck, ชื่อลีกปัจจุบัน, ปุ่มพับ/กางข้อมูลไอเทม, ปุ่มเปิด Settings และปุ่มปิด
 */
import { memo } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ParsedItem } from "../types/poe2";

interface OverlayHeaderProps {
  item: ParsedItem | null;
  league: string;
  filtersCollapsed?: boolean;
  onToggleFilters?: () => void;
}

export const OverlayHeader = memo(function OverlayHeader({
  item,
  league,
  filtersCollapsed = false,
  onToggleFilters,
}: OverlayHeaderProps) {
  return (
    <header className="min-topbar compact-pc-header locked-topbar eval-util-bar">
      <div className="min-brand">
        <span className="eval-brand-mark">◆ sykCheck</span>
        <span className="min-league" title={`Active League: ${league}`}>
          {league}
        </span>
      </div>

      <div className="header-actions">
        {item && onToggleFilters && (
          <button
            type="button"
            className="tiny-btn eval-collapse-btn"
            onClick={onToggleFilters}
            title={filtersCollapsed ? "Show item details" : "Collapse item details"}
          >
            {filtersCollapsed ? "▼ Item" : "▲ Item"}
          </button>
        )}
        {!item && (
          <button
            type="button"
            className="tiny-btn"
            onClick={() => void invoke("open_window", { label: "map_tablet" })}
            title="Open Map & Tablet Window"
          >
            Map/Tab
          </button>
        )}
        <button
          type="button"
          className="min-icon-btn"
          onClick={() => void invoke("open_window", { label: "settings" })}
          title="Settings (Shift+Space)"
        >
          ⚙
        </button>
        <button
          type="button"
          className="min-icon-btn pc-close-btn"
          onClick={() =>
            void invoke("hide_window", {
              label: "main",
              refocusGame: true,
            })
          }
          title="Close (Space / Esc)"
        >
          ×
        </button>
      </div>
    </header>
  );
});
