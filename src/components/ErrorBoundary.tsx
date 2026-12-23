import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      let friendly = 'Something went wrong. Please reload the page and try again.';
      if (this.state.message.includes('Quota exceeded')) {
        friendly = 'Daily database quota exceeded. It will reset automatically tomorrow.';
      } else if (this.state.message.includes('Missing or insufficient permissions')) {
        friendly = 'You do not have permission to view this data. Please sign in again.';
      }
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19] px-6">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
            <img
              src="/brand/teradrive-wordmark.png"
              alt="TeraDrive"
              className="h-12 w-auto max-w-[220px] rounded-lg bg-white px-1 py-0.5 object-contain mx-auto mb-4"
              draggable={false}
            />
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 leading-relaxed">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
