type EventCallback<T = unknown> = (data: T) => void;

export class EventEmitter {
  private listeners: Map<string, EventCallback[]> = new Map();

  on<T>(event: string, callback: EventCallback<T>): void {
    const existing = this.listeners.get(event);
    if (existing) {
      existing.push(callback as EventCallback);
    } else {
      this.listeners.set(event, [callback as EventCallback]);
    }
  }

  once<T>(event: string, callback: EventCallback<T>): void {
    const wrapper: EventCallback = (data) => {
      this.off(event, wrapper);
      callback(data as T);
    };
    this.on(event, wrapper);
  }

  off<T>(event: string, callback: EventCallback<T>): void {
    const existing = this.listeners.get(event);
    if (!existing) return;
    const filtered = existing.filter((cb) => cb !== callback);
    if (filtered.length === 0) {
      // Avoid leaking empty arrays for events with no remaining listeners
      this.listeners.delete(event);
    } else {
      this.listeners.set(event, filtered);
    }
  }

  emit<T>(event: string, data?: T): void {
    const callbacks = this.listeners.get(event);
    if (!callbacks || callbacks.length === 0) return;
    // Iterate over a snapshot: listeners registered or removed by a callback
    // during this emit only take effect on the next emit.
    for (const cb of [...callbacks]) {
      cb(data);
    }
  }

  removeAllListeners(event?: string): void {
    if (event) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }
}
