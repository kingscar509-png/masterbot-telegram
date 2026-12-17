import { checkDatabase } from "../../lib/db";

export default async function handler(req,res) {
  try {
    const db=await checkDatabase();
    return res.status(200).json({ok:true,service:"masterbot-telegram",database:"connected",telegramConfigured:Boolean(process.env.TELEGRAM_BOT_TOKEN),databaseName:db.database});
  } catch(error) {
    console.error("Health check failed:",error.message);
    return res.status(503).json({ok:false,service:"masterbot-telegram",database:"unavailable"});
  }
}
