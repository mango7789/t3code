interface CacheEntry<T> {
  value: T;
  approximateSize: number;
}

export class LRUCache<T> {
  private cache = new Map<string, CacheEntry<T>>();
  private totalSize = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxMemoryBytes: number,
  ) {}

  get(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) {
      return null;
    }

    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, approximateSize: number): void {
    if (approximateSize > this.maxMemoryBytes) {
      return;
    }

    this.delete(key);
    const oldest = this.cache.keys();
    while (
      this.cache.size >= this.maxEntries ||
      this.totalSize + approximateSize > this.maxMemoryBytes
    ) {
      const next = oldest.next();
      if (next.done) break;
      this.delete(next.value);
    }
    this.cache.set(key, { value, approximateSize });
    this.totalSize += approximateSize;
  }

  peek(key: string): T | null {
    return this.cache.get(key)?.value ?? null;
  }

  delete(key: string): void {
    const entry = this.cache.get(key);
    if (!entry) return;
    this.totalSize -= entry.approximateSize;
    this.cache.delete(key);
  }
}
