import type { Metadata, Viewport } from "next";
import { Inter, Poppins, DM_Sans, Manrope } from "next/font/google";
import "./globals.css";

// Each font exposes a CSS variable. brand.ts points --font-sans at the one the gym picked.
const inter   = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-poppins", display: "swap" });
const dmSans  = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans", display: "swap" });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap" });

export const metadata: Metadata = {
  title: "Psync",
  description: "Gym management for Indian gyms",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0f14" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${poppins.variable} ${dmSans.variable} ${manrope.variable}`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var d=document.documentElement;var t=localStorage.getItem("psync.theme");var dark=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var theme=dark?"dark":"light";d.dataset.theme=theme;d.style.colorScheme=theme;if(dark){d.classList.add("dark");}else{d.classList.remove("dark");}var raw=localStorage.getItem("psync:brand");if(raw){var b=JSON.parse(raw);var r={sharp:{sm:"4px",md:"6px",lg:"8px",xl:"12px"},soft:{sm:"8px",md:"12px",lg:"16px",xl:"22px"},round:{sm:"12px",md:"18px",lg:"24px",xl:"32px"}}[b&&b.radius]||null;if(r){d.style.setProperty("--radius-sm",r.sm);d.style.setProperty("--radius-md",r.md);d.style.setProperty("--radius-lg",r.lg);d.style.setProperty("--radius-xl",r.xl);d.style.setProperty("--radius-pill",b.radius==="sharp"?"6px":"999px");}}}catch(e){}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
