import React from 'react';

interface ChunkLoadBoundaryProps {
  children: React.ReactNode;
  failureMessage: string;
  retryLabel: string;
}

interface ChunkLoadBoundaryState {
  failed: boolean;
}

/** Provides a TV-friendly recovery action if a lazy screen fails to load. */
export class ChunkLoadBoundary extends React.Component<
  ChunkLoadBoundaryProps,
  ChunkLoadBoundaryState
> {
  state: ChunkLoadBoundaryState = { failed: false };

  static getDerivedStateFromError(): ChunkLoadBoundaryState {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-5 bg-[#0b0d14] p-8 text-center">
          <p className="max-w-xl text-base font-semibold text-zinc-200">{this.props.failureMessage}</p>
          <button
            type="button"
            className="tv-focusable min-w-36 rounded-xl bg-[var(--tv-accent)] px-6 py-3 text-sm font-black text-black"
            onClick={() => window.location.reload()}
          >
            {this.props.retryLabel}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
