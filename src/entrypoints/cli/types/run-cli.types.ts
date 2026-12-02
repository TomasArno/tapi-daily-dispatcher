/** Something the CLI closes when it ends, whatever way it ends. */
export type Closer = () => Promise<void> | void;

/** What a CLI's `main` receives from `runCli`. */
export interface CliContext {
  /** Registers a resource to close after `main`, in reverse order of registration. */
  readonly onClose: (closer: Closer) => void;
}

/** The process-level effects of a CLI, replaceable in tests. */
export interface CliRuntime {
  /** Records the exit code the process ends with. */
  readonly exit: (code: number) => void;
  /** Writes one line to stderr. */
  readonly stderr: (line: string) => void;
  /** The environment the CLI reads (`LOG_LEVEL`). */
  readonly env: Readonly<Record<string, string | undefined>>;
}
