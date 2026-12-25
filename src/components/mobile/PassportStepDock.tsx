import { ChevronDown, ChevronUp, Crop, Printer } from "lucide-react";

export type PassportStep = "upload" | "crop" | "bg-clothes" | "adjust" | "print";

interface PassportStepDockProps {
  currentStep: PassportStep;
  mobileToolsOpen: boolean;
  onSelectStep: (step: "crop") => void;
  onSelectPrint: () => void;
  onToggleTools: () => void;
}

/**
 * Native mobile bottom dock for the simplified 2-step passport flow
 * (1. Crop & Ready → 2. Print Preview) plus the tools show/hide toggle.
 */
export function PassportStepDock({
  currentStep,
  mobileToolsOpen,
  onSelectStep,
  onSelectPrint,
  onToggleTools,
}: PassportStepDockProps) {
  const steps = [
    { id: "crop" as const, label: "1. Crop", icon: Crop, active: currentStep !== "print" },
    { id: "print" as const, label: "2. Print", icon: Printer, active: currentStep === "print" },
  ];

  return (
    <nav
      aria-label="Passport Editor Tools"
      className="order-3 md:hidden shrink-0 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-slate-200 dark:border-zinc-800 px-1 pt-1 pb-safe grid grid-cols-3 gap-0.5 rounded-t-xl"
    >
      {steps.map((step) => {
        const Icon = step.icon;
        return (
          <button
            key={step.id}
            type="button"
            aria-current={step.active ? "step" : undefined}
            onClick={() => {
              if (step.id === "print") {
                onSelectPrint();
                return;
              }
              onSelectStep("crop");
            }}
            className={`flex min-h-[44px] flex-col items-center justify-center py-2 rounded-lg transition-colors cursor-pointer ${
              step.active
                ? "text-amber-700 dark:text-amber-400 bg-amber-50/90 dark:bg-amber-950/40"
                : "text-slate-500 dark:text-zinc-400"
            }`}
          >
            <Icon className="w-4 h-4 mb-0.5" />
            <span className="text-[11px] font-bold leading-none">{step.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        aria-expanded={mobileToolsOpen}
        onClick={onToggleTools}
        className={`flex min-h-[44px] flex-col items-center justify-center py-2 rounded-lg transition-colors cursor-pointer ${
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
        <span className="text-[11px] font-bold leading-none">
          {mobileToolsOpen ? "Hide" : "Tools"}
        </span>
      </button>
    </nav>
  );
}
