import ValtList from "./ValtList";

type ValueType =
  | "string"
  | "list"
  | "set"
  | "hash";

type MapProps = {
  value: string;
  ttl: number | null;
};

type StringValue = {
  type: "string";
  value: MapProps;
};

type ListValue = {
  type: "list";
  value: ValtList;
};

type ValtValue = StringValue | ListValue | {
  type: Exclude<ValueType, "string" | "list">;
  value: unknown;
};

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

    this.storage.set(key, { type: "string", value: { value, ttl: time } });
  }

  get(key: string): string | null {
    const data = this.storage.get(key);

    if (data === undefined) {
      return null;
    }

    if (data.type === "string") {
      if (data.value.ttl !== null && Date.now() >= data.value.ttl) {
        this.delete(key);
        return null;
      }
      return data.value.value;
    }

    return null;
  }

  delete(key: string) {
    this.storage.delete(key);
  }

  rpush(key: string, ...value: string[]): number {
    let entry = this.storage.get(key);
    if (entry === undefined) {
      entry = { type: "list", value: new ValtList() };
      this.storage.set(key, entry);
    }

    if (entry.type !== "list") {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    const length = entry.value.rpush(...value);
    this.notifyWaiting(key);
    return length;
  }

  lpush(key: string, ...value: string[]): number {
    let entry = this.storage.get(key);

    if (entry === undefined) {
      entry = { type: "list", value: new ValtList() };
      this.storage.set(key, entry);
    }

    if (entry.type !== "list") {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    const length = entry.value.lpush(...value);
    this.notifyWaiting(key);
    return length;
  }

  lrange(key: string, start: number, stop: number): string[] | null {
    const entry = this.storage.get(key);

    if (entry === undefined) {
      return null;
    }

    if (entry.type !== "list") {
      throw new Error(
        "WRONGTYPE Operation against a key holding the wrong type of value",
      );
    }

    return entry.value.lrange(start, stop);
  }

  lpop(key: string, itemNumber: number | null = null) {
    const entry = this.storage.get(key);

    if(entry === undefined) {
      return null;
    }

    if (entry.type !== "list") {
      throw new Error(
        "WRONGTPE Operation against a key holding no value"
      )
    }

    return entry.value.lpop(itemNumber);
  }

  blpop(key: string, timeout: number): Promise<[string, string] | null> {
    const entry = this.storage.get(key);

    if (entry?.type === "list") {
      const value = entry.value.lpop();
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
    if (entry?.type !== "list") {
      return;
    }

    while (queue.length > 0) {
      const value = entry.value.lpop();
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

  type(key: string): ValueType | null {
    const entry = this.storage.get(key);

    if (entry === undefined) {
      return null;
    }

    if (
      entry.type === "string" &&
      entry.value.ttl !== null &&
      Date.now() >= entry.value.ttl
    ) {
      this.delete(key);
      return null;
    }

    return entry.type;
  }
}
