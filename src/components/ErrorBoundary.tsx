/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Studio-styled React Error Boundary for graceful crash recovery.
 */

import React from "react";
import { AlertTriangle, Home, RefreshCcw, RotateCcw } from "lucide-react";
import { reportClientError } from "../utils/clientTelemetry";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  toolName?: string;
  compact?: boolean;
  onResetToHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: "",
  };
  declare props: Readonly<ErrorBoundaryProps>;

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "An unexpected rendering error occurred.",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      `Studio runtime error caught by ErrorBoundary (${this.props.toolName || "App"}):`,
      error,
      info.componentStack
    );
    reportClientError({
      type: "boundary",
      message: error?.message || "React ErrorBoundary crash",
      stack: `${error?.stack ?? ""}\n\nComponent stack:${info.componentStack ?? ""}`,
      path: typeof window !== "undefined" ? window.location.pathname : "/",
    });
  }

  private handleResetView = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  private handleBackHome = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onResetToHome?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      const { toolName, compact, onResetToHome } = this.props;
      return (
        <div
          className={`${
            compact ? "min-h-[60dvh] rounded-2xl" : "min-h-[100dvh]"
          } w-full bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 flex items-center justify-center p-4`}
        >
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h1 className="text-base font-bold text-slate-900 dark:text-white">
                  {toolName ? `${toolName} View Interrupted` : "Studio View Interrupted"}
                </h1>
                <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                  A canvas or document processing error interrupted this workspace. Your other studio tools and browser drafts remain safe.
                </p>
              </div>
            </div>

            {this.state.errorMessage && (
              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-mono text-slate-600 dark:text-zinc-400 break-words">
                {this.state.errorMessage}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleResetView}
                className="flex-1 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry Workspace</span>
              </button>
              {onResetToHome ? (
                <>
                  <button
                    type="button"
                    onClick={this.handleBackHome}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Home className="w-3.5 h-3.5" />
                    <span>Back to All Tools</span>
                  </button>
                  <button
                    type="button"
                    onClick={this.handleReload}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCcw className="w-3.5 h-3.5" />
                    <span>Reload Studio</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCcw className="w-3.5 h-3.5" />
                  <span>Reload Studio</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
