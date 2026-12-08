import ValtList from "./ValtList";

type MapProps = {
  value: string;
  ttl: number | null;
};

type ValtValue = string | ValtList | MapProps;

type BLPopWaiter = {
  resolve: (value: [string, string] | null) => void;
  timer?: ReturnType<typeof setTimeout>;
};

export class DB {
  storage = new Map<string, ValtValue>();
  waiting = new Map<string, BLPopWaiter[]>();

  set(
    key: string,
    value: string,
    ttlCommand: string | null = null,
    ttl: number | null = null,
  ) {
    const expiry = ttl === null ? null : Number(ttl);
    let time: number | null = null;
    if (ttlCommand === "EX" && expiry) {
      time = Date.now() + expiry * 1000;
    } else if (ttlCommand === "PX" && expiry) {
      time = Date.now() + expiry;
    }

    this.storage.set(key, { value, ttl: time });
  }

  get(key: string): string | null {
    const data = this.storage.get(key);

    if (data === undefined) {
      return null;
    }

    if (typeof data === "object" && "ttl" in data) {
      if (data.ttl !== null && Date.now() >= data.ttl) {
        this.delete(key);
        return null;
      }
      return "value" in data ? data.value : null;
    }

    return null;
  }

  delete(key: string) {
    this.storage.delete(key);
  }

  rpush(key: string, ...value: string[]): number {
    let list = this.storage.get(key);
    if (list === undefined) {
      list = new ValtList();
      this.storage.set(key, list);
    }

    if (!(list instanceof ValtList)) {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    const length = list.rpush(...value);
    this.notifyWaiting(key);
    return length;
  }

  lpush(key: string, ...value: string[]): number {
    let list = this.storage.get(key);

    if (list === undefined) {
      list = new ValtList();
      this.storage.set(key, list);
    }

    if (!(list instanceof ValtList)) {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    const length = list.lpush(...value);
    this.notifyWaiting(key);
    return length;
  }

  lrange(key: string, start: number, stop: number): string[] | null {
    const entry = this.storage.get(key);

    if (entry === undefined) {
      return null;
    }

    if (!(entry instanceof ValtList)) {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    return entry.lrange(start, stop);
  }

  lpop(key: string, itemNumber: number | null = null) {
    const entry = this.storage.get(key);

    if(entry === undefined) {
      return null;
    }

    if(!(entry instanceof ValtList)) {
      throw new Error(
        "WRONGTPE Operation against a key holding no value"
      )
    }

    return entry.lpop(itemNumber);
  }

  blpop(key: string, timeout: number): Promise<[string, string] | null> {
    const entry = this.storage.get(key);

    if (entry instanceof ValtList) {
      const value = entry.lpop();
      if (value !== undefined) {
        return Promise.resolve([key, value]);
      }
    } else if (entry !== undefined) {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    return new Promise<[string, string] | null>((resolve) => {
      const waiter: BLPopWaiter = { resolve };
      const queue = this.waiting.get(key) || [];

      if (timeout > 0) {
        waiter.timer = setTimeout(() => {
          const waitingQueue = this.waiting.get(key);
          if (!waitingQueue) {
            return;
          }

          const index = waitingQueue.indexOf(waiter);
          if (index === -1) {
            return;
          }

          waitingQueue.splice(index, 1);
          if (waitingQueue.length === 0) {
            this.waiting.delete(key);
          }

          resolve(null);
        }, timeout * 1000);
      }

      queue.push(waiter);
      this.waiting.set(key, queue);
    });
  }

  private notifyWaiting(key: string) {
    const queue = this.waiting.get(key);
    if (!queue?.length) {
      return;
    }

    const entry = this.storage.get(key);
    if (!(entry instanceof ValtList)) {
      return;
    }

    while (queue.length > 0) {
      const value = entry.lpop();
      if (value === undefined) {
        break;
      }

      const waiter = queue.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve([key, value]);
      }
    }

    if (queue.length === 0) {
      this.waiting.delete(key);
    }
  }
}
