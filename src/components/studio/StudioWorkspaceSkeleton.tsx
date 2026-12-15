export function StudioWorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading Studio Workspace"
      className="flex flex-col md:flex-row gap-2.5 w-full flex-1 min-h-[420px] h-full overflow-hidden studio-enter"
    >
      {/* Left sidebar skeleton matching studio workbench geometry */}
      <div className="hidden md:flex md:w-[270px] lg:w-[300px] shrink-0 rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex-col gap-4">
        <div className="space-y-2 pb-3 border-b border-slate-100 dark:border-zinc-800">
          <div className="h-3.5 w-32 rounded-md bg-slate-200/80 dark:bg-zinc-800 animate-pulse" />
          <div className="h-2.5 w-44 rounded-md bg-slate-100 dark:bg-zinc-800/60 animate-pulse" />
        </div>
        <div className="space-y-2.5">
          <div className="h-9 w-full rounded-xl bg-slate-100 dark:bg-zinc-800/70 animate-pulse" />
          <div className="h-9 w-full rounded-xl bg-slate-100 dark:bg-zinc-800/70 animate-pulse" />
          <div className="h-9 w-full rounded-xl bg-slate-100 dark:bg-zinc-800/70 animate-pulse" />
          <div className="h-20 w-full rounded-xl bg-slate-100/80 dark:bg-zinc-800/50 animate-pulse" />
        </div>
        <div className="mt-auto h-10 w-full rounded-xl bg-amber-200/60 dark:bg-amber-900/30 animate-pulse" />
      </div>

      {/* Right stage skeleton */}
      <div className="flex-1 min-w-0 rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between gap-3">
          <div className="h-4 w-48 rounded-md bg-slate-200/80 dark:bg-zinc-800 animate-pulse" />
          <div className="flex items-center gap-2">
            <div className="h-7 w-16 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />
            <div className="h-7 w-20 rounded-lg bg-slate-100 dark:bg-zinc-800 animate-pulse" />
          </div>
        </div>
        <div className="flex-1 rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 flex flex-col items-center justify-center gap-2.5 p-8">
          <div className="h-11 w-11 rounded-2xl bg-amber-100/80 dark:bg-amber-950/50 animate-pulse" />
          <div className="h-3.5 w-44 rounded-md bg-slate-200/80 dark:bg-zinc-800 animate-pulse" />
          <div className="h-2.5 w-60 rounded-md bg-slate-100 dark:bg-zinc-800/60 animate-pulse" />
        </div>
      </div>
      <span className="sr-only">Loading Studio Workspace...</span>
    </div>
  );
}
