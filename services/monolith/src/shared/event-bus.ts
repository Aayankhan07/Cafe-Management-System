import { EventEmitter } from 'events';

class EventBus {
  private emitter = new EventEmitter();

  // Publish event asynchronously so it doesn't block request threads
  publish(event: string, payload: any): void {
    setImmediate(() => {
      try {
        console.log(`[EventBus] Publishing event "${event}":`, JSON.stringify(payload, null, 2));
        this.emitter.emit(event, payload);
      } catch (err) {
        console.error(`[EventBus] Error in publisher for "${event}":`, err);
      }
    });
  }

  // Subscribe to events
  subscribe(event: string, callback: (payload: any) => void | Promise<void>): void {
    this.emitter.on(event, async (payload) => {
      try {
        await callback(payload);
      } catch (err) {
        console.error(`[EventBus] Error in subscriber for "${event}":`, err);
      }
    });
  }
}

export const eventBus = new EventBus();
export default eventBus;
