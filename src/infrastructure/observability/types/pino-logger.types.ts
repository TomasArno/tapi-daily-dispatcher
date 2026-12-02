/** Level, constant fields and output of the logger. */
export interface PinoLoggerOptions {
  readonly level?: string;
  /** Extra fields on every line, e.g. the process name. */
  readonly base?: Readonly<Record<string, string>>;
  /** Where lines go; defaults to stdout. Tests pass an in-memory stream. */
  readonly destination?: {
    /** Receives each serialised log line. */
    write(line: string): void;
  };
}
