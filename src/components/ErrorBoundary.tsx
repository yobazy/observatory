import { writeClipboard } from "../nebula/clipboard";
import { Component, type ReactNode } from "react";
import { Scrim } from "./Scrim";

/** Without this, an error thrown while rendering unmounts the whole app and
 *  leaves a blank window. Agents keep running in the daemon either way, so
 *  reloading the view is always safe. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; where: string }> {
  state = { error: null as Error | null, where: "" };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error("[nebula] render error:", error, info.componentStack);
    // Where it broke, to copy out: a built app has no console to look in.
    this.setState({ where: `${error.stack ?? ""}\n\nComponents:${info.componentStack ?? ""}`.trim() });
  }

  render() {
    const { error, where } = this.state;
    if (!error) return this.props.children;
    return (
      <Scrim role="alert">
        <div className="dialog dialog-narrow">
          <h2>Something went wrong</h2>
          <p className="dialog-error">{error.message}</p>
          <p className="dialog-body">Your agents are still running in the daemon. Reloading the view is safe.</p>
          {where && (
            <details className="dialog-where">
              <summary>Where it broke</summary>
              <pre>{where}</pre>
            </details>
          )}
          <footer className="dialog-foot">
            {where && (
              <button className="btn" onClick={() => void writeClipboard(`${error.message}\n\n${where}`)}>
                Copy details
              </button>
            )}
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </footer>
        </div>
      </Scrim>
    );
  }
}
