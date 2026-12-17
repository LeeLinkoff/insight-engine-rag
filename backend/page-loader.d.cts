export interface PageSnapshot {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  html: string;
  sourceId: string;
  method: string;
  needsBrowser: boolean;
  reason: string | null;
  fetchedAt: number;
  cached?: boolean;
  attempts?: Record<string, unknown>[];
  failureCode?: string | null;
}
export class PageLoadError extends Error {
  code: string;
  status: number;
  retryAfter: number;
  attempts?: Record<string, unknown>[];
}
export function createPageLoader(options?: { headers?: Record<string, string> }): {
  load(url: string): Promise<PageSnapshot>;
  clear(): void;
  getDetails(id: string): Record<string, unknown> | null;
};
export function safeError(value: unknown): string;
