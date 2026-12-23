import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    if (error && error.message && (/websocket/i.test(error.message) || /closed without opened/i.test(error.message))) {
      return { hasError: false };
    }
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    if (error && error.message && (/websocket/i.test(error.message) || /closed without opened/i.test(error.message))) {
      return;
    }
    console.error('Uncaught error in React component tree:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 text-center font-mono">
          <div className="max-w-md w-full bg-neutral-900 border border-red-800 p-6 shadow-2xl">
            <h2 className="text-xl font-bold text-red-500 mb-3 uppercase tracking-wider">
              An unexpected error occurred
            </h2>
            <p className="text-xs text-neutral-400 mb-4 leading-relaxed">
              The application encountered a runtime issue. Click below to reload and restore normal operation.
            </p>
            {this.state.error && (
              <pre className="text-left bg-black p-3 text-[11px] text-red-400 overflow-x-auto border border-neutral-800 mb-5 max-h-40 whitespace-pre-wrap">
                {this.state.error.toString()}
              </pre>
            )}
            <button
              onClick={() => {
                this.setState({ hasError: false, error: undefined });
                window.location.reload();
              }}
              className="w-full bg-red-700 hover:bg-red-600 text-white py-2.5 px-4 text-xs font-bold uppercase tracking-widest transition-colors cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
