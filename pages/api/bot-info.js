export default async function handler(req,res) {
  if (req.method !== "GET") return res.status(405).json({ok:false});
  try {
    const token=process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return res.status(503).json({ok:false});
    const response=await fetch("https://api.telegram.org/bot"+token+"/getMe");
    const data=await response.json();
    if (!data.ok) throw new Error("Telegram getMe failed");
    return res.status(200).json({ok:true,username:data.result.username,firstName:data.result.first_name});
  } catch(error) {
    console.error("Bot info error:",error.message);
    return res.status(503).json({ok:false});
  }
}
