import { CreditCard, FileSignature, LayoutGrid, MoreHorizontal, Printer } from "lucide-react";

export type StudioAppId = "home" | "passport" | "image-studio" | "pdf" | "id-scan" | "compress";

interface MobileAppDockProps {
  activeApp: StudioAppId;
  moreSheetOpen: boolean;
  onSelectApp: (app: Exclude<StudioAppId, "image-studio" | "compress">) => void;
  onToggleMore: () => void;
}

/** Native mobile five-tab dock for the home hub and the passport upload screen. */
export function MobileAppDock({
  activeApp,
  moreSheetOpen,
  onSelectApp,
  onToggleMore,
}: MobileAppDockProps) {
  return (
    <nav
      aria-label="Mobile app navigation"
      className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 gap-1 border-t border-slate-200 bg-white/95 px-1.5 pt-1.5 pb-safe shadow-[0_-6px_20px_rgba(0,0,0,0.06)] backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95 md:hidden"
    >
      {[
        { id: "home" as const, label: "Home", icon: LayoutGrid },
        { id: "passport" as const, label: "Passport", icon: Printer },
        { id: "pdf" as const, label: "PDF", icon: FileSignature },
        { id: "id-scan" as const, label: "ID Scan", icon: CreditCard },
      ].map((item) => {
        const Icon = item.icon;
        const isActive = activeApp === item.id && !moreSheetOpen;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={isActive ? "page" : undefined}
            onClick={() => onSelectApp(item.id)}
            className={`relative flex min-h-[48px] cursor-pointer flex-col items-center justify-center rounded-xl py-1 transition-colors ${
              isActive
                ? "bg-amber-50 text-amber-700 dark:bg-amber-950/45 dark:text-amber-400"
                : "text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute top-0.5 h-0.5 w-6 rounded-full bg-amber-600 dark:bg-amber-400"
              />
            )}
            <Icon className="mb-1 h-[18px] w-[18px]" />
            <span className="text-[11px] font-bold leading-none">{item.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        aria-expanded={moreSheetOpen}
        aria-label="More studio tools and settings"
        onClick={onToggleMore}
        className={`relative flex min-h-[48px] cursor-pointer flex-col items-center justify-center rounded-xl py-1 transition-colors ${
          moreSheetOpen
            ? "bg-amber-50 text-amber-700 dark:bg-amber-950/45 dark:text-amber-400"
            : "text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
        }`}
      >
        {moreSheetOpen && (
          <span
            aria-hidden="true"
            className="absolute top-0.5 h-0.5 w-6 rounded-full bg-amber-600 dark:bg-amber-400"
          />
        )}
        <MoreHorizontal className="mb-1 h-[18px] w-[18px]" />
        <span className="text-[11px] font-bold leading-none">More</span>
      </button>
    </nav>
  );
}
