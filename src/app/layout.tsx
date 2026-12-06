import type { Metadata, Viewport } from "next";
import {
  Plus_Jakarta_Sans,
  Source_Serif_4,
  Hind_Siliguri,
} from "next/font/google";
import "@/styles/themes.css";
import { ThemeSync } from "@/components/ui/ThemeSwitcher";
import { OfflineProvider } from "@/components/ui/OfflineProvider";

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

const BOI_PORI_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#1f7a5c"/><g transform="translate(14,14) scale(1.5)" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></g></svg>'
)}`;

export const metadata: Metadata = {
  title: "Boi Pori — Personal PDF Archive & Reader",
  description:
    "Organize and read your PDF books across desktop and mobile with eye-friendly themes, highlights, bookmarks, and pen notes.",
  manifest: "/manifest.json",
  icons: {
    icon: [{ url: BOI_PORI_ICON, type: "image/svg+xml" }],
    shortcut: [BOI_PORI_ICON],
    apple: [{ url: BOI_PORI_ICON, type: "image/svg+xml" }],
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
        {children}
      </body>
    </html>
  );
}