import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import { RestaurantProvider } from "@/lib/store/restaurant-store";
import { BrowserCompatibilityGuard } from "@/components/common/browser-compatibility-guard";
import { Toaster } from "sonner";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-sans",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "DROPOUT Cafe & Restro | QR Menu & Ordering",
  description:
    "Artisanal Brews, Woodfired Comforts & Conversations. Order from your table (Tables 01-10) with instant UPI or Pay at Counter.",
  keywords: [
    "DROPOUT Cafe",
    "QR Menu",
    "Restaurant POS",
    "Specialty Coffee",
    "Woodfired Pizza",
    "Jaipur Cafe",
    "Rajasthan Cafe",
    "Mahapura Cafe",
    "JKLU Cafe",
  ],
  authors: [{ name: "DROPOUT Cafe & Restro" }],
  icons: {
    icon: [
      { url: "/logo.png", type: "image/png" },
      { url: "/icon.png", type: "image/png" },
    ],
    shortcut: "/logo.png",
    apple: "/logo.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#FAF8F5",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={geistSans.variable}>
      <body className="min-h-screen bg-background font-sans antialiased text-foreground">
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
        <RestaurantProvider>
          <BrowserCompatibilityGuard />
          {children}
          <Toaster
            position="top-center"
            richColors
            toastOptions={{
              style: {
                borderRadius: "1rem",
              },
            }}
          />
        </RestaurantProvider>
      </body>
    </html>
  );
}
