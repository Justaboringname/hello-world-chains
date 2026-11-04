import Link from "next/link";
import { cookies } from "next/headers";
import { signOut } from "@/app/auth/actions";
import { Avatar } from "@/components/avatar";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/submit-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { ToolNav } from "@/components/tool-nav";
import { requireAdmin } from "@/lib/auth";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

// The shell around every page. It checks too, so the header never renders
// for anyone else, but each page and Server Action still calls
// requireAdmin() itself: layouts don't re-run on client navigation.
export default async function ToolLayout({ children }: LayoutProps<"/">) {
  const admin = await requireAdmin();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <div className="min-h-screen font-sans">
      <a
        href="#content"
        className="sr-only z-50 rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3 dark:bg-white dark:text-zinc-900"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-10">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <Logo />
            <span>Hello World</span>
            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              Prompt chains
            </span>
          </Link>
          <ToolNav />
          <div className="ml-auto flex items-center gap-3">
            <ThemeToggle initial={theme} />
            <span className="hidden items-center gap-2 md:flex" title={admin.email ?? undefined}>
              <Avatar src={admin.avatarUrl} name={admin.name} decorative />
              <span className="max-w-40 truncate text-sm font-medium">{admin.name}</span>
            </span>
            <form action={signOut}>
              <SubmitButton
                pendingLabel="…"
                className="px-3 py-1.5 text-zinc-600 hover:bg-zinc-900/[0.05] hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/5 dark:hover:text-white"
              >
                Sign out
              </SubmitButton>
            </form>
          </div>
        </div>
      </header>

      <main id="content" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        {children}
      </main>
    </div>
  );
}
