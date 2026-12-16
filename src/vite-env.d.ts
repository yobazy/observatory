/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "dev" in Observatory Dev's build (scripts/dev-app.sh). */
  readonly VITE_OBSERVATORY_CHANNEL?: string;
  /** The commit of main it was built from. */
  readonly VITE_OBSERVATORY_COMMIT?: string;
}
