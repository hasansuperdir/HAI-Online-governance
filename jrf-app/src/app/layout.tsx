import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "HAI Job Requests", description: "Job requests and projects, HAI" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@600&display=swap" rel="stylesheet" />
      </head>
      <body>
        <nav className="top">
          <Link className="brand" href="/">HAI Job Requests</Link>
          {user && (
            <>
              <Link href="/">My work</Link>
              <Link href="/jrf/new">New request</Link>
              <Link href="/status">Status</Link>
              <Link href="/account">Account</Link>
              <form action="/auth/signout" method="post"><button className="back" type="submit">Sign out</button></form>
            </>
          )}
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
