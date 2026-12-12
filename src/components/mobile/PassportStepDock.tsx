import { ChevronDown, ChevronUp, Crop, Layers, Printer, Sliders } from "lucide-react";

export type PassportStep = "upload" | "crop" | "bg-clothes" | "adjust" | "print";

interface PassportStepDockProps {
  currentStep: PassportStep;
  mobileToolsOpen: boolean;
  onSelectStep: (step: Exclude<PassportStep, "upload">) => void;
  onSelectPrint: () => void;
  onToggleTools: () => void;
}

/**
 * Native mobile bottom dock for the four passport editing steps plus a
 * tools show/hide toggle. All state transitions stay in App.
 */
export function PassportStepDock({
  currentStep,
  mobileToolsOpen,
  onSelectStep,
  onSelectPrint,
  onToggleTools,
}: PassportStepDockProps) {
  return (
    <nav
      aria-label="Passport Editor Tools"
      className="order-3 md:hidden shrink-0 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-slate-200 dark:border-zinc-800 px-1 pt-1 pb-safe grid grid-cols-5 gap-0.5 rounded-t-xl"
    >
      {[
        { id: "crop" as const, label: "Crop", icon: Crop },
        { id: "bg-clothes" as const, label: "BG", icon: Layers },
        { id: "adjust" as const, label: "Color", icon: Sliders },
        { id: "print" as const, label: "Print", icon: Printer },
      ].map((step) => {
        const Icon = step.icon;
        const isActive = currentStep === step.id;
        return (
          <button
            key={step.id}
            type="button"
            onClick={() => {
              if (step.id === "print") {
                onSelectPrint();
                return;
              }
              onSelectStep(step.id);
            }}
            className={`flex flex-col items-center justify-center py-1.5 rounded-lg transition-colors cursor-pointer ${
              isActive
                ? "text-amber-700 dark:text-amber-400 bg-amber-50/90 dark:bg-amber-950/40"
                : "text-slate-500 dark:text-zinc-400"
            }`}
          >
            <Icon className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold leading-none">{step.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onToggleTools}
        className={`flex flex-col items-center justify-center py-1.5 rounded-lg transition-colors cursor-pointer ${
          mobileToolsOpen
            ? "bg-amber-700 text-white"
            : "text-slate-600 dark:text-zinc-300 bg-slate-100/80 dark:bg-zinc-800/80"
        }`}
      >
        {mobileToolsOpen ? (
          <ChevronDown className="w-4 h-4 mb-0.5" />
        ) : (
          <ChevronUp className="w-4 h-4 mb-0.5" />
        )}
        <span className="text-[10px] font-bold leading-none">
          {mobileToolsOpen ? "Hide" : "Tools"}
        </span>
      </button>
    </nav>
  );
}
