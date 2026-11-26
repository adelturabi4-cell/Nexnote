import type { Metadata } from "next";
import { ThemeProvider } from "./theme-provider";
import "./globals.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "NexNote — Notes and tasks",
  description: "Capture notes, organize tasks, and manage your calendar.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body><ThemeProvider>{children}</ThemeProvider></body>
    </html>
  );
}
