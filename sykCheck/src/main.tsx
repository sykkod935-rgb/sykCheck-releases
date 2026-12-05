/**
 * จุดเริ่มต้นของ UI ทั้งหมดในแอป sykCheck
 * แยกโหลดเฉพาะโค้ดของหน้าต่างที่เปิดอยู่ตามค่า ?mode=... (เพื่อประหยัด RAM)
 * - ไม่ใส่ mode        = หน้าต่างหลัก Price Check (App.tsx)
 * - ?mode=mod_bounds   = หน้าต่างลิ้นชัก Min/Max ด้านซ้าย (ModBoundsWindow.tsx)
 * - ?mode=listing_card = หน้าต่างการ์ดไอเทมลอยตอนชี้เมาส์ (ListingCardWindow.tsx)
 * - ?mode=map_tablet   = หน้าต่างกรอง Map & Tablet (MapTabletWindow.tsx)
 * - ?mode=settings     = หน้าต่างตั้งค่า (SettingsWindow.tsx)
 * - ?mode=toast        = หน้าต่างแจ้งเตือนสถานะกลางล่างจอ (ToastWindow.tsx)
 * - ?mode=highlight    = วงแหวนไฮไลต์ตำแหน่งไอเทมในเกม (คลิกทะลุได้)
 */
import { Component, lazy, Suspense, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import "./App.css";

// Per-window code splitting so lightweight windows (highlight, toast, settings, map_tablet)
// only load and retain their own minimal JS chunk in WebView2 RAM.
const App = lazy(() => import("./App"));
const MapTabletWindow = lazy(() =>
  import("./components/MapTabletWindow").then((m) => ({
    default: m.MapTabletWindow,
  })),
);
const SettingsWindow = lazy(() =>
  import("./components/SettingsWindow").then((m) => ({
    default: m.SettingsWindow,
  })),
);
const ToastWindow = lazy(() =>
  import("./components/ToastWindow").then((m) => ({
    default: m.ToastWindow,
  })),
);
const ListingCardWindow = lazy(() =>
  import("./components/ListingCardWindow").then((m) => ({
    default: m.ListingCardWindow,
  })),
);
const ModBoundsWindow = lazy(() =>
  import("./components/ModBoundsWindow").then((m) => ({
    default: m.ModBoundsWindow,
  })),
);

function ItemHighlightOverlay() {
  return (
    <div className="item-highlight-root">
      <div className="item-highlight-ring">
        <span className="hl-corner hl-tl" />
        <span className="hl-corner hl-tr" />
        <span className="hl-corner hl-bl" />
        <span className="hl-corner hl-br" />
        <div className="item-highlight-disc" />
      </div>
    </div>
  );
}

class OverlayErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="overlay-shell">
          <div className="min-frame" style={{ padding: 16, gap: 10 }}>
            <div className="empty-title">Overlay Recovered</div>
            <div className="listings-error">{this.state.error.message}</div>
            <button
              type="button"
              className="min-primary-btn"
              onClick={() => this.setState({ error: null })}
            >
              Reset Overlay
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const windowMode =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("mode")
    : null;

function renderRoot() {
  if (windowMode === "highlight") {
    return <ItemHighlightOverlay />;
  }
  if (windowMode === "toast") {
    return (
      <Suspense fallback={null}>
        <ToastWindow />
      </Suspense>
    );
  }
  if (windowMode === "listing_card") {
    return (
      <OverlayErrorBoundary>
        <Suspense fallback={null}>
          <ListingCardWindow />
        </Suspense>
      </OverlayErrorBoundary>
    );
  }
  if (windowMode === "mod_bounds") {
    return (
      <OverlayErrorBoundary>
        <Suspense fallback={null}>
          <ModBoundsWindow />
        </Suspense>
      </OverlayErrorBoundary>
    );
  }
  if (windowMode === "map_tablet") {
    return (
      <OverlayErrorBoundary>
        <Suspense fallback={null}>
          <MapTabletWindow />
        </Suspense>
      </OverlayErrorBoundary>
    );
  }
  if (windowMode === "settings") {
    return (
      <OverlayErrorBoundary>
        <Suspense fallback={null}>
          <SettingsWindow />
        </Suspense>
      </OverlayErrorBoundary>
    );
  }
  return (
    <OverlayErrorBoundary>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </OverlayErrorBoundary>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  renderRoot(),
);
