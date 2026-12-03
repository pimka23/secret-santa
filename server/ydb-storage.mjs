import { MetadataCredentialsProvider } from "@ydbjs/auth/metadata";
import { Driver } from "@ydbjs/core";
import { query } from "@ydbjs/query";
import { Timestamp } from "@ydbjs/value/primitive";

let connection;

function connect() {
  if (!connection) {
    const driver = new Driver(process.env.YDB_CONNECTION_STRING, {
      credentialsProvider: new MetadataCredentialsProvider(),
    });
    connection = driver.ready(AbortSignal.timeout(6000)).then(() => query(driver)).catch(error => {
      driver.close();
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

function roomAccess(sql, id) {
  return {
    async get() {
      const [[row]] = await sql`SELECT room FROM santa_rooms WHERE id = ${id}`;
      return row?.room == null ? undefined : JSON.parse(row.room);
    },
    async put(_key, room) {
      const expires = new Timestamp(new Date(room.expiresAt));
      await sql`UPSERT INTO santa_rooms (id, room, expires_at)
        VALUES (${id}, ${JSON.stringify(room)}, ${expires})`;
    },
    setAlarm() {
      // The table TTL deletes expired rooms.
    },
  };
}

export function ydbRoomStorage(id) {
  return {
    async get() {
      return roomAccess(await connect(), id).get();
    },
    async transaction(callback) {
      const sql = await connect();
      return sql.begin({ isolation: "serializableReadWrite", idempotent: true }, tx => callback(roomAccess(tx, id)));
    },
  };
}
