import { checkDatabase } from "../../lib/db";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false });
  }
  try {
    const db = await checkDatabase();
    return res.status(200).json({ ok: true, service: "masterbot-telegram", database: "connected", name: db.database, serverTime: db.server_time });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    return res.status(503).json({ ok: false, service: "masterbot-telegram", database: "unavailable" });
  }
}
