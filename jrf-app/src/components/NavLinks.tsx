"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "My work", match: (p: string) => p === "/" },
  { href: "/jrf/new", label: "New request", match: (p: string) => p === "/jrf/new" },
  { href: "/status", label: "Status", match: (p: string) => p.startsWith("/status") },
  { href: "/account", label: "Account", match: (p: string) => p.startsWith("/account") },
];

export default function NavLinks({ isAdmin, isFinance }: { isAdmin: boolean; isFinance: boolean }) {
  const path = usePathname();
  const links = [
    ...LINKS,
    ...(isAdmin || isFinance ? [{ href: "/budget", label: "Budget codes", match: (p: string) => p.startsWith("/budget") }] : []),
    ...(isAdmin ? [{ href: "/admin", label: "Admin", match: (p: string) => p.startsWith("/admin") }] : []),
  ];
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
