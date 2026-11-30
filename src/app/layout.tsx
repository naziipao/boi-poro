import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Literata } from "next/font/google";
import "@/styles/themes.css";
import { ThemeSync } from "@/components/ui/ThemeSwitcher";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const literata = Literata({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const BOI_PORI_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#d9822b"/><g transform="translate(14,14) scale(1.5)" fill="none" stroke="#12110f" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></g></svg>'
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
    { media: "(prefers-color-scheme: light)", color: "#f5f3ee" },
    { media: "(prefers-color-scheme: dark)", color: "#12110f" },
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
      className={`${inter.variable} ${literata.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-dvh overflow-x-hidden antialiased selection:bg-amber-500/25">
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}