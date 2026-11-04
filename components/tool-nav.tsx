"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Prompt chains", icon: "⛓️" },
  { href: "/runs", label: "All runs", icon: "🧪" },
] as const;

function isActive(pathname: string, href: string) {
  // Everything under /chains belongs to the chains list.
  if (href === "/") return pathname === "/" || pathname.startsWith("/chains");
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function ToolNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Sections" className="flex gap-1">
      {ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              active
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-900/[0.05] hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/5 dark:hover:text-white"
            }`}
          >
            <span aria-hidden>{item.icon}</span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
