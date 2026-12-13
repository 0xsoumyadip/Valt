import * as net from "net";
import { RESPParser, RESLEncoder } from "redis-parser-ts";
import { DB } from "./db/ValtMap.ts";

const db = new DB();

setInterval(() => {
  const now = Date.now();

  for (const [key, entry] of db.storage) {
    if (
      entry.type === "string" &&
      entry.value.ttl !== null &&
      now >= entry.value.ttl
    ) {
      db.delete(key);
    }
  }
}, 100);

const server: net.Server = net.createServer((connection: net.Socket) => {
  const parser = new RESPParser();

  parser.on("message", async (message) => {
    if (message.type !== "array" || !message.value?.length) {
      connection.write(RESLEncoder.error("ERR invalid command"));
      return;
    }

    const parts = message.value;
    const command = parts[0]?.value?.toString().toUpperCase();

    switch (command) {
      case "PING": {
        connection.write(RESLEncoder.simple("PONG"));
        return;
      }
      case "ECHO": {
        if (parts.length !== 2) {
          connection.write(
            RESLEncoder.error("ERROR wrong numbers of arguments"),
          );
          return;
        }
        connection.write(RESLEncoder.bulk(String(parts[1].value) ?? ""));
        return;
      }
      case "SET": {
        if (parts.length < 3) {
          connection.write(
            RESLEncoder.error("ERROR wrong numbers of arguments"),
          );
          return;
        }

        let ttlCommand: string | null = null;
        let ttl: number | null = null;
        if (parts.length === 5) {
          ttlCommand = String(parts[3].value).toUpperCase();
          ttl = Number(parts[4].value);

          if (
            (ttlCommand !== "EX" && ttlCommand !== "PX") ||
            !Number.isInteger(ttl) ||
            ttl <= 0
          ) {
            connection.write(RESLEncoder.error("ERROR syntax error"));
            return;
          }
        } else if (parts.length !== 3) {
          connection.write(
            RESLEncoder.error("ERROR wrong numbers of arguments"),
          );
          return;
        }

        db.set(String(parts[1].value), String(parts[2].value), ttlCommand, ttl);
        connection.write(RESLEncoder.simple("OK"));
        return;
      }
      case "GET": {
        if (parts.length !== 2) {
          connection.write(
            RESLEncoder.error("ERROR wrong number of arguments"),
          );
          return;
        }
        const value = db.get(String(parts[1].value));
        connection.write(RESLEncoder.bulk(value));
        return;
      }

      case "RPUSH": {
        if (parts.length < 3) {
          connection.write(
            RESLEncoder.error(
              "ERR wrong number of arguments for 'rpush' command",
            ),
          );
          return;
        }

        const datas = db.lrange(String(parts[1].value), 0, -1);
        datas?.map((data) => {
          if (data === String(parts[2].value)) {
            connection.write("");
          }
        });

        const key = String(parts[1].value);
        const values: string[] = [];
        for (let i = 2; i < parts.length; i++) {
          values.push(String(parts[i].value));
        }
        const value = db.rpush(key, ...values);
        connection.write(RESLEncoder.integer(value));
        return;
      }

      case "LPUSH": {
        if (parts.length < 2) {
          connection.write(
            RESLEncoder.error("ERROR wrong number of arguments"),
          );
        }

        const datas = db.lrange(String(parts[1].value), 0, -1);
        datas?.map((data) => {
          if (data === String(parts[2].value)) {
            connection.write("");
          }
        });

        const key = String(parts[1].value);
        const values: string[] = [];
        for (let i = 2; i < parts.length; i++) {
          values.push(String(parts[i].value));
        }
        const value = db.lpush(key, ...values);
        connection.write(RESLEncoder.integer(value));
        return;
      }

      case "LRANGE": {
        if (parts.length !== 4) {
          connection.write(
            RESLEncoder.error("ERROR wrong number of arguments."),
          );
        }

        const value =
          db.lrange(
            String(parts[1].value),
            Number(parts[2].value),
            Number(parts[3].value),
          ) ?? [];

        connection.write(RESLEncoder.array(value));
        return;
      }

      case "LLEN": {
        if(parts.length !== 2) {
          connection.write(
            RESLEncoder.error("ERROR worng number of arguments")
          )
        }

        const values = db.lrange(String(parts[1].value), 0, -1) ?? [];

        connection.write(RESLEncoder.integer(values.length));
        return;
      }

      case "LPOP": {
        if (parts.length < 2 || parts.length > 3) {
          connection.write(
            RESLEncoder.error("ERROR wrong number of arguments"),
          );
          return;
        }

        const key = String(parts[1].value);
        const count = parts.length === 3 ? Number(parts[2].value) : null;

        if (count !== null && (!Number.isInteger(count) || count < 0)) {
          connection.write(
            RESLEncoder.error("ERROR value is not an integer or out of range"),
          );
          return;
        }

        const response = db.lpop(key, count);

        if (count === null) {
          connection.write(
            RESLEncoder.bulk(typeof response === "string" ? response : null),
          );
          return;
        }

        connection.write(
          RESLEncoder.array(Array.isArray(response) ? response : []),
        );
        return;
      }

      case "BLPOP": {
        if (parts.length !== 3) {
          connection.write(
            RESLEncoder.error("ERROR wrong number of arguments for 'blpop' command"),
          );
          return;
        }

        const key = String(parts[1].value);
        const timeoutValue = String(parts[2].value);
        const timeout = Number(timeoutValue);
        if (timeoutValue.trim() === "" || !Number.isFinite(timeout)) {
          connection.write(
            RESLEncoder.error("ERR timeout is not a float or out of range"),
          );
          return;
        }
        if (timeout < 0) {
          connection.write(RESLEncoder.error("ERR timeout is negative"));
          return;
        }

        const response = await db.blpop(key, timeout);
        connection.write(response === null ? "*-1\r\n" : RESLEncoder.array(response));
        return;
      }

      case "TYPE": {
        if (parts.length !== 2) {
          connection.write(
            RESLEncoder.error("ERR wrong number of arguments for 'type' command"),
          );
          return;
        }

        const key = String(parts[1].value);
        const data = db.type(key);

        connection.write(RESLEncoder.simple(data ?? "none"));
        return;
      }
      default:
        connection.write(RESLEncoder.simple("wrong argument"));
    }
  });

  parser.on("error", (error) => {
    console.error(error);
  });

  connection.on("data", (data: Buffer) => {
    parser.feed(data);
  });
});

server.listen(6379, () => {
  console.log("Server is running at port 6379");
});
