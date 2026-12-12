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
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-slate-200 dark:border-zinc-800 px-1.5 pt-1.5 pb-safe grid grid-cols-5 gap-1 shadow-[0_-6px_20px_rgba(0,0,0,0.08)]"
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
            onClick={() => onSelectApp(item.id)}
            className={`min-h-[46px] flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
              isActive
                ? "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                : "text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <Icon className="w-[18px] h-[18px] mb-0.5" />
            <span className="text-[10px] font-bold leading-none">{item.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        aria-expanded={moreSheetOpen}
        aria-label="More studio tools and settings"
        onClick={onToggleMore}
        className={`min-h-[46px] flex flex-col items-center justify-center py-1 rounded-xl transition-colors cursor-pointer ${
          moreSheetOpen
            ? "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
            : "text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
        }`}
      >
        <MoreHorizontal className="w-[18px] h-[18px] mb-0.5" />
        <span className="text-[10px] font-bold leading-none">More</span>
      </button>
    </nav>
  );
}
