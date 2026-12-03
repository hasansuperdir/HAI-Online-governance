"use client";
import { useEffect } from "react";

// Keeps the sticky header height in --hs-h, and opens, scrolls to and focuses the section a link points at.
export default function SectionNav({ openId }: { openId?: string }) {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".jrf-sticky");
    const setH = () => document.documentElement.style.setProperty("--hs-h", `${(header?.offsetHeight ?? 0) + 12}px`);
    setH();
    const ro = header ? new ResizeObserver(setH) : null;
    if (header) ro!.observe(header);

    const go = (id: string) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el instanceof HTMLDetailsElement) el.open = true;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      const target = el.querySelector<HTMLElement>("textarea, input:not([type=hidden]), select, summary") ?? el;
      setTimeout(() => target.focus({ preventScroll: true }), 300);
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute("href")!.slice(1);
      if (!id || !document.getElementById(id)) return;
      e.preventDefault();
      history.replaceState(null, "", `#${id}`);
      go(id);
    };
    document.addEventListener("click", onClick);
    const initial = window.location.hash.slice(1) || openId;
    if (initial) go(initial);
    return () => { document.removeEventListener("click", onClick); ro?.disconnect(); };
  }, [openId]);
  return null;
}
