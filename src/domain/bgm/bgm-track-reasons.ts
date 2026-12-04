type BgmTrackReason = { readonly trackUri: string; readonly reason: string };

export class BgmTrackReasons {
  private readonly entries: readonly BgmTrackReason[];

  constructor(entries: readonly BgmTrackReason[]) {
    this.entries = Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
  }

  setReason(trackUri: string, reason: string): BgmTrackReasons {
    const trimmed = reason.trim();
    const hasEntry = this.entries.some((entry) => entry.trackUri === trackUri);
    if (trimmed.length === 0 && !hasEntry) return this;
    const entries = trimmed.length === 0
      ? this.entries.filter((entry) => entry.trackUri !== trackUri)
      : hasEntry
        ? this.entries.map((entry) => entry.trackUri === trackUri ? { trackUri, reason: trimmed } : entry)
        : [...this.entries, { trackUri, reason: trimmed }];
    return new BgmTrackReasons(entries);
  }

  toSnapshot(): readonly BgmTrackReason[] {
    return this.entries.map(({ trackUri, reason }) => ({ trackUri, reason }));
  }
}
