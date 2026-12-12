import { Loader2 } from "lucide-react";

export function StudioWorkspaceSkeleton() {
  return (
    <div className="w-full min-h-[380px] flex flex-col items-center justify-center gap-3 p-8 text-slate-500 dark:text-zinc-400">
      <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
      <p className="text-xs font-semibold tracking-wide">
        Loading Studio Workspace...
      </p>
    </div>
  );
}
