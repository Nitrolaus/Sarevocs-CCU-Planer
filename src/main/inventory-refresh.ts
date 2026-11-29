import { DailyRefresh, systemClock, type RefreshClock } from '../scheduling/daily-refresh';

/** Startup and one daily read of the selected profile. Never opens interactive authentication. */
export class InventoryRefresh {
  private readonly schedule: DailyRefresh;
  private closed = false;
  private cancelRetry?: () => void;
  constructor(private refresh: (accountId: string, retried?: boolean) => Promise<unknown>, private selected: () => string | null,
    private interactive: (accountId: string) => boolean, private clock: RefreshClock = systemClock) {
    this.schedule = new DailyRefresh(async () => {
      this.cancelRetry?.();
      this.cancelRetry = undefined;
      const id = this.selected();
      if (id) await this.read(id, false);
    }, clock);
  }
  private async read(id: string, retried: boolean) {
    if (this.closed || this.selected() !== id || this.interactive(id)) return;
    const result = await this.refresh(id, retried);
    if (this.closed || retried || this.selected() !== id || this.interactive(id) ||
        !result || typeof result !== 'object' || !('status' in result) || result.status !== 'unavailable' ||
        !('retryable' in result) || result.retryable !== true) return;
    this.cancelRetry = this.clock.arm(() => {
      this.cancelRetry = undefined;
      void this.read(id, true).catch(() => {});
    }, 5000);
  }
  start() { this.schedule.start(); }
  close() { this.closed = true; this.cancelRetry?.(); this.cancelRetry = undefined; this.schedule.close(); }
}
