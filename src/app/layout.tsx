import type { Metadata, Viewport } from "next";
import {
  Plus_Jakarta_Sans,
  Source_Serif_4,
  Hind_Siliguri,
} from "next/font/google";
import "@/styles/themes.css";
import { ThemeSync } from "@/components/ui/ThemeSwitcher";
import { OfflineProvider } from "@/components/ui/OfflineProvider";
import { PullToRefresh } from "@/components/ui/PullToRefresh";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-source-serif",
  display: "swap",
});

// Bengali fallback so Bangla book titles render nicely. Not preloaded: the browser only
// downloads it when a page actually contains Bengali characters.
const bengali = Hind_Siliguri({
  subsets: ["bengali"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-bengali",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "Boi Pori — Personal PDF Archive & Reader",
  description:
    "Organize and read your PDF books across desktop and mobile with eye-friendly themes, highlights, bookmarks, and pen notes.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: [{ url: "/favicon.ico" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Boi Pori",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1311" },
  ],
};

// Prevents white screen flash before React hydrates your saved theme
const themeInitScript = `
  (function() {
    try {
      var raw = localStorage.getItem('boi-pori-prefs');
      if (raw) {
        var parsed = JSON.parse(raw);
        var theme = parsed && parsed.state && parsed.state.uiTheme;
        if (theme) document.documentElement.setAttribute('data-theme', theme);
      }
    } catch (e) {}
  })();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${jakarta.variable} ${sourceSerif.variable} ${bengali.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {/* Open connections to the services every screen talks to before the first request */}
        {process.env.NEXT_PUBLIC_SUPABASE_URL && (
          <link
            rel="preconnect"
            href={process.env.NEXT_PUBLIC_SUPABASE_URL}
            crossOrigin=""
          />
        )}
        <link rel="dns-prefetch" href="https://www.googleapis.com" />
      </head>
      <body className="min-h-dvh overflow-x-hidden antialiased selection:bg-[var(--accent-soft)]">
        <ThemeSync />
        <OfflineProvider />
        <PullToRefresh />
        {children}
      </body>
    </html>
  );
}