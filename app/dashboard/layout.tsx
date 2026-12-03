import type { Viewport } from "next";
import { Suspense } from "react";
import { Sidebar } from "./components/Sidebar";
import { RouteGuard } from "./components/RouteGuard";

// viewport-fit=cover lets the tab bar and top bar use the iPhone safe-area insets.
// Zoom is never disabled; inputs are 16px on touch devices instead.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0f14" },
  ],
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="ps-shell" style={{ flexDirection: "column" }}>
      <Sidebar />
      <main className="ps-main">
        <Suspense>
          <RouteGuard>{children}</RouteGuard>
        </Suspense>
      </main>
    </div>
  );
}
