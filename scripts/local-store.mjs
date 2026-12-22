import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

export function localStore() {
  const db = new DatabaseSync(":memory:");
  for (const name of readdirSync("drizzle").filter(n=>n.endsWith(".sql")).sort())
    db.exec(readFileSync("drizzle/"+name,"utf8"));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return { bind(...args) {
        return {
          first: async () => stmt.get(...args) || null,
          all: async () => ({results:stmt.all(...args)}),
          run: async () => ({meta:stmt.run(...args)})
        };
      }};
    },
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const results=[];
        for (const stmt of stmts) results.push(await stmt.run());
        db.exec("COMMIT");
        return results;
      } catch (err) { db.exec("ROLLBACK"); throw err; }
    },
    close:()=>db.close()
  };
}
