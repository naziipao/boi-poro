import type { Metadata, Viewport } from "next";
import { Inter, Literata } from "next/font/google";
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

export const metadata: Metadata = {
  title: "Boi Pori — Personal PDF Library & Reader",
  description:
    "Organize and read your PDF books across desktop and mobile with eye-friendly themes, highlights, bookmarks, and pen notes.",
  manifest: "/manifest.json",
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
    { media: "(prefers-color-scheme: light)", color: "#f7f8fa" },
    { media: "(prefers-color-scheme: dark)", color: "#121418" },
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
      className={`${inter.variable} ${literata.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-dvh overflow-x-hidden antialiased selection:bg-indigo-500/20">
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}