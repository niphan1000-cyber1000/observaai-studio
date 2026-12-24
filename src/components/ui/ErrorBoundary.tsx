import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onResetDemoData?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is captured and presented via fallback UI without leaking internals.
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="bg-[#0f172a] border border-red-500/40 rounded-lg p-6 max-w-xl mx-auto my-12 space-y-4"
      >
        <div className="flex items-center gap-2.5 text-red-400">
          <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-100">
            Unable to render this view
          </h2>
        </div>
        <p className="text-sm text-slate-400 leading-relaxed">
          {this.state.message}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-orange-600 hover:bg-orange-500 text-white rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Try Again
          </button>
          {this.props.onResetDemoData && (
            <button
              type="button"
              onClick={() => {
                this.props.onResetDemoData?.();
                this.handleRetry();
              }}
              className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
            >
              Reset Demo Data
            </button>
          )}
        </div>
      </div>
    );
  }
}
