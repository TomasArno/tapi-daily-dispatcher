/** The payload of the scheduled event that triggers a reconciliation. */
export interface ReconcileEvent {
  /** 'YYYY-MM-DD'; defaults to the business day that just ended. */
  readonly date?: string;
}
