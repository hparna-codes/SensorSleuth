import "./globals.css";
export const metadata = { title: "SensorSleuth", description: "AI agents that tell real pollution events from sensor failures" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body className="min-h-screen antialiased"><a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-amber-500 focus:px-3 focus:py-2 focus:text-black">Skip to main content</a>{children}</body></html>);
}
