"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "My work", match: (p: string) => p === "/" },
  { href: "/jrf/new", label: "New request", match: (p: string) => p === "/jrf/new" },
  { href: "/status", label: "Status", match: (p: string) => p.startsWith("/status") },
  { href: "/account", label: "Account", match: (p: string) => p.startsWith("/account") },
];

export default function NavLinks({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const links = isAdmin ? [...LINKS, { href: "/admin", label: "Admin", match: (p: string) => p.startsWith("/admin") }] : LINKS;
  return (
    <>
      {links.map((l) => (
        <Link key={l.href} href={l.href} className={l.match(path) ? "active" : ""} aria-current={l.match(path) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </>
  );
}
