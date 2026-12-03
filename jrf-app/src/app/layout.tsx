import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { supabaseServer } from "@/lib/supabase/server";
import NavLinks from "@/components/NavLinks";

export const metadata: Metadata = { title: "HAI Job Requests", description: "Job requests and projects, HAI" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: myRoles } = user
    ? await supabase.from("user_roles").select("role").eq("user_id", user.id)
    : { data: [] as { role: string }[] };
  const has = (r: string) => Boolean(myRoles?.some((x) => x.role === r));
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
              <NavLinks isAdmin={has("admin")} isFinance={has("finance")} isHai={has("hai") || has("admin")} />
              <form action="/auth/signout" method="post"><button className="back" type="submit">Sign out</button></form>
            </>
          )}
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
