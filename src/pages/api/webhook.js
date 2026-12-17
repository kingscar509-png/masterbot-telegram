import { query } from "../../lib/db";
import { handleAdminMessage, handleAdminCallback, deliverProductCode, deliverProductById } from "../../lib/telegram-products";
import { handleDirectoryAdminMessage, handleDirectoryAdminCallback, handleDirectoryAdminKindCallback, handleDirectoryCallback } from "../../lib/telegram-directory";

function keyboard(rows) { return { inline_keyboard: rows }; }
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
async function telegram(token, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.description || "Telegram API error");
  return data.result;
}
async function rememberCustomer(message) {
  const u = message.from || {};
  await query(
    `INSERT INTO customers (telegram_user_id, chat_id, username, first_name, last_name, language_code, last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (telegram_user_id) DO UPDATE SET
       chat_id=EXCLUDED.chat_id, username=EXCLUDED.username,
       first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
       language_code=EXCLUDED.language_code, last_seen_at=NOW()`,
    [u.id, message.chat.id, u.username || null, u.first_name || null, u.last_name || null, u.language_code || null]
  );
}
async function home(token, chatId, messageId) {
  const result = await query("SELECT id, name, emoji FROM categories WHERE is_active=TRUE ORDER BY sort_order, name");
  const rows = result.rows.map(c => [{ text: (c.emoji || "📁") + " " + c.name, callback_data: "cat:" + c.id }]);
  rows.push([{ text: "🔎 Rechercher", callback_data: "search" }]);
  rows.push([{ text: "⭐ Mes favoris", callback_data: "favorites" }, { text: "💬 Demande personnalisée", callback_data: "request" }]);
  rows.push([{ text: "📢 Canaux à découvrir", callback_data: "dir:channels" }, { text: "👥 Groupes", callback_data: "dir:groups" }]);
  rows.push([{ text: "🌐 Sites utiles", callback_data: "dir:sites" }, { text: "ℹ️ Aide", callback_data: "dir:help" }]);
  rows.push([{ text: "⭐ Bibliothèque Premium", callback_data: "premium" }]);
  const payload = {
    chat_id: chatId, text: "Bienvenue dans <b>Masterbot</b> 🤖\n\nExplore le catalogue, découvre des prompts, documents et ressources numériques.\n\nChoisis une catégorie :",
    parse_mode: "HTML", reply_markup: keyboard(rows)
  };
  if (messageId) {
    try { await telegram(token, "editMessageText", { ...payload, message_id: messageId }); return; } catch (_) {}
  }
  await telegram(token, "sendMessage", payload);
}
async function category(token, chatId, messageId, id) {
  const cats = await query("SELECT id,name,emoji FROM categories WHERE id=$1 AND is_active=TRUE", [id]);
  if (!cats.rowCount) return home(token, chatId, messageId);
  const products = await query(
    `SELECT id,title,access_level FROM products
     WHERE category_id=$1 AND status='published'
     ORDER BY is_featured DESC,sort_order,title LIMIT 40`, [id]
  );
  const rows = products.rows.map(p => [{
    text: (p.access_level === "premium" ? "⭐ " : "📄 ") + p.title,
    callback_data: "prod:" + p.id
  }]);
  const sub = await query("SELECT id,name FROM subcategories WHERE category_id=$1 AND is_active=TRUE ORDER BY sort_order,name", [id]);
  for (const s of sub.rows) rows.push([{ text: "📂 " + s.name, callback_data: "sub:" + s.id }]);
  rows.push([{ text: "⬅️ Menu principal", callback_data: "home" }]);
  const c = cats.rows[0];
  const text = (c.emoji || "📁") + " <b>" + escapeHtml(c.name) + "</b>\n\n" +
    (products.rowCount ? "Choisis un produit :" : "Aucun produit publié dans cette catégorie pour le moment.");
  await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: keyboard(rows) });
}
async function subcategory(token, chatId, messageId, id) {
  const sub = await query("SELECT id,name,category_id FROM subcategories WHERE id=$1 AND is_active=TRUE", [id]);
  if (!sub.rowCount) return home(token, chatId, messageId);
  const products = await query(
    `SELECT id,title,access_level FROM products
     WHERE subcategory_id=$1 AND status='published'
     ORDER BY is_featured DESC,sort_order,title LIMIT 40`, [id]
  );
  const rows = products.rows.map(p => [{ text: (p.access_level === "premium" ? "⭐ " : "📄 ") + p.title, callback_data: "prod:" + p.id }]);
  rows.push([{ text: "⬅️ Retour catégorie", callback_data: "cat:" + sub.rows[0].category_id }]);
  const text = "📂 <b>" + escapeHtml(sub.rows[0].name) + "</b>\n\n" +
    (products.rowCount ? "Choisis un produit :" : "Aucun produit publié dans cette sous-catégorie pour le moment.");
  await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: keyboard(rows) });
}
async function product(token, chatId, messageId, id, customerId) {
  const result = await query(
    `SELECT p.*,c.name AS category_name,s.name AS subcategory_name
     FROM products p LEFT JOIN categories c ON c.id=p.category_id
     LEFT JOIN subcategories s ON s.id=p.subcategory_id
     WHERE p.id=$1 AND p.status='published'`, [id]
  );
  if (!result.rowCount) return home(token, chatId, messageId);
  const p = result.rows[0];
  await query("INSERT INTO product_history (customer_id,product_id,action) VALUES ($1,$2,'view')", [customerId, p.id]);
  const price = p.price_amount === null ? "Prix : à communiquer" : "Prix : " + p.price_amount + " " + p.price_currency;
  let body = "📄 <b>" + escapeHtml(p.title) + "</b>\n";
  body += "📁 " + escapeHtml(p.category_name || "Sans catégorie") + (p.subcategory_name ? " · " + escapeHtml(p.subcategory_name) : "") + "\n";
  body += (p.access_level === "premium" ? "⭐ Premium" : "🆓 Gratuit") + "\n" + escapeHtml(price) + "\n\n";
  body += escapeHtml(p.description || "");
  if (p.access_level === "free" && p.content_text) body += "\n\n<pre>" + escapeHtml(p.content_text) + "</pre>";
  if (p.external_url && p.delivery_type === "link") body += "\n\n" + escapeHtml(p.external_url);
  const rows = [[{ text: "⭐ Ajouter aux favoris", callback_data: "fav:" + p.id }]];
  if (p.access_level === "premium") rows.push([{ text: "💳 Acheter · " + (p.price_amount === null ? "Prix à confirmer" : p.price_amount + " " + p.price_currency), callback_data: "buy:" + p.id }]);
  else if (p.delivery_type === "file") rows.push([{ text: "📥 Recevoir le fichier", callback_data: "get:" + p.id }]);
  rows.push([{ text: "⬅️ Retour catalogue", callback_data: "home" }]);
  await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: body.slice(0, 3900), parse_mode: "HTML", reply_markup: keyboard(rows) });
}
async function favoritesMenu(token,chatId,customerId) {
  const result=await query(`SELECT p.id,p.title,p.access_level FROM favorites f
    JOIN products p ON p.id=f.product_id WHERE f.customer_id=$1 AND p.status='published'
    ORDER BY f.created_at DESC LIMIT 30`,[customerId]);
  const rows=result.rows.map(p=>[{text:(p.access_level==="premium"?"⭐ ":"📄 ")+p.title,callback_data:"prod:"+p.id}]);
  rows.push([{text:"⬅️ Menu principal",callback_data:"home"}]);
  await telegram(token,"sendMessage",{chat_id:chatId,text:result.rowCount?"⭐ <b>Mes favoris</b>":"Tu n'as pas encore de favoris. Ouvre un produit et ajoute-le avec ⭐.",parse_mode:"HTML",reply_markup:keyboard(rows)});
}
async function submitRequest(token,message,customerId,content) {
  const text=String(content||"").trim().slice(0,3500);
  if(!text) {
    await telegram(token,"sendMessage",{chat_id:message.chat.id,text:"Pour envoyer une demande, écris : /request suivi de ce que tu recherches.\nExemple : /request Je cherche un guide PDF sur l'agriculture tropicale."});
    return;
  }
  const result=await query("INSERT INTO customer_requests(customer_id,subject,message) VALUES($1,$2,$3) RETURNING id",[customerId,text.slice(0,100),text]);
  const admins=await query(`SELECT c.chat_id FROM admin_users a JOIN customers c ON c.telegram_user_id=a.telegram_user_id
    WHERE a.is_active=TRUE AND c.chat_id IS NOT NULL`);
  const who=message.from?.username?"@"+message.from.username:(message.from?.first_name||"Client");
  for(const admin of admins.rows) {
    try { await telegram(token,"sendMessage",{chat_id:admin.chat_id,text:"📩 Nouvelle demande Masterbot\nClient : "+who+"\nDemande : "+text+"\nRéférence : "+result.rows[0].id}); } catch(e) {}
  }
  await telegram(token,"sendMessage",{chat_id:message.chat.id,text:"✅ Ta demande a bien été transmise. Nous te répondrons directement ici dès que possible."});
}
async function searchResults(token, chatId, term) {
  const result = await query(
    `SELECT id,title,access_level FROM products
     WHERE status='published' AND (title ILIKE $1 OR description ILIKE $1 OR content_text ILIKE $1)
     ORDER BY is_featured DESC,sort_order,title LIMIT 20`, ["%" + term.slice(0,80) + "%"]
  );
  const rows = result.rows.map(p => [{ text: (p.access_level === "premium" ? "⭐ " : "📄 ") + p.title, callback_data: "prod:" + p.id }]);
  rows.push([{ text: "🏠 Menu principal", callback_data: "home" }]);
  await telegram(token, "sendMessage", { chat_id: chatId, text: result.rowCount ? "🔎 <b>Résultats de recherche</b>" : "Aucun résultat trouvé. Essaie un autre mot-clé.", parse_mode: "HTML", reply_markup: keyboard(rows) });
}
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (expected && req.headers["x-telegram-bot-api-secret-token"] !== expected) return res.status(401).json({ ok: false });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(500).json({ ok: false, error: "Bot token not configured" });
  try {
    const update = req.body || {};
    if (update.callback_query) {
      const q = update.callback_query;
      if (await handleAdminCallback(token, q)) return res.status(200).json({ ok: true });
      if (await handleDirectoryAdminKindCallback(token, q)) return res.status(200).json({ ok: true });
      if (await handleDirectoryAdminCallback(token, q)) return res.status(200).json({ ok: true });
      const callbackAck = { callback_query_id: q.id };
      if (q.data?.startsWith("fav:")) callbackAck.text = "Ajouté aux favoris ⭐";
      await telegram(token, "answerCallbackQuery", callbackAck);
      const chatId = q.message?.chat?.id, messageId = q.message?.message_id;
      if (!chatId || !messageId) return res.status(200).json({ ok: true });
      const customer = await query("SELECT id FROM customers WHERE telegram_user_id=$1", [q.from.id]);
      const customerId = customer.rows[0]?.id;
      if (q.data === "home") await home(token, chatId, messageId);
      else if (q.data === "dir:channels" || q.data === "dir:groups" || q.data === "dir:sites" || q.data === "dir:help") await handleDirectoryCallback(token, q);
      else if (q.data === "premium") await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: "⭐ <b>Bibliothèque Premium</b>\n\nLes contenus Premium seront accessibles après activation du système d'accès. Les paiements ne sont pas encore ouverts.", parse_mode: "HTML", reply_markup: keyboard([[{ text: "⬅️ Menu principal", callback_data: "home" }]]) });
      else if (q.data === "search") await telegram(token, "sendMessage", { chat_id: chatId, text: "Envoie /search suivi du mot-clé à rechercher.\nExemple : /search agriculture" });
      else if (q.data === "favorites" && customerId) await favoritesMenu(token,chatId,customerId);
      else if (q.data === "request") await telegram(token,"sendMessage",{chat_id:chatId,text:"💬 Décris ce que tu recherches avec la commande /request.\nExemple : /request Je cherche un modèle de CV professionnel."});
      else if (q.data.startsWith("cat:")) await category(token, chatId, messageId, q.data.slice(4));
      else if (q.data.startsWith("sub:")) await subcategory(token, chatId, messageId, q.data.slice(4));
      else if (q.data.startsWith("prod:") && customerId) await product(token, chatId, messageId, q.data.slice(5), customerId);
      else if (q.data.startsWith("get:")) await deliverProductById(token, chatId, q.data.slice(4));
      else if (q.data.startsWith("buy:")) await deliverProductById(token, chatId, q.data.slice(4));
      else if (q.data.startsWith("fav:") && customerId) {
        const id = q.data.slice(4);
        await query("INSERT INTO favorites (customer_id,product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [customerId,id]);
        await telegram(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Ajouté aux favoris ⭐" });
      }
      return res.status(200).json({ ok: true });
    }
    const message = update.message;
    if (message?.chat?.id && message.from) {
      await rememberCustomer(message);
      const customerState=await query("SELECT is_blocked FROM customers WHERE telegram_user_id=$1",[message.from.id]);
      if(customerState.rows[0]?.is_blocked) {
        await telegram(token,"sendMessage",{chat_id:message.chat.id,text:"Ton accès à cette boutique est temporairement suspendu. Contacte l'assistance si tu penses qu'il s'agit d'une erreur."});
        return res.status(200).json({ok:true});
      }
      if (await handleDirectoryAdminMessage(token, message)) return res.status(200).json({ ok: true });
      if (await handleAdminMessage(token, message)) return res.status(200).json({ ok: true });
      const raw = (message.text || "").trim();
      if (await deliverProductCode(token, message, raw)) return res.status(200).json({ ok: true });
      const command = raw.split(" ")[0].split("@")[0].toLowerCase();
      if (command === "/start" || command === "/catalogue") await home(token, message.chat.id);
      else if (command === "/search") {
        const firstSpace = raw.indexOf(" ");
        const term = firstSpace >= 0 ? raw.slice(firstSpace + 1).trim() : "";
        if (term) await searchResults(token, message.chat.id, term);
        else await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Indique un mot-clé. Exemple : /search agriculture" });
      } else if (command === "/favorites") {
        const customer=await query("SELECT id FROM customers WHERE telegram_user_id=$1",[message.from.id]);
        if(customer.rowCount) await favoritesMenu(token,message.chat.id,customer.rows[0].id);
      } else if (command === "/request") {
        const firstSpace=raw.indexOf(" ");
        const text=firstSpace>=0?raw.slice(firstSpace+1).trim():"";
        const customer=await query("SELECT id FROM customers WHERE telegram_user_id=$1",[message.from.id]);
        if(customer.rowCount) await submitRequest(token,message,customer.rows[0].id,text);
      } else if (command === "/premium") await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⭐ La bibliothèque Premium sera activée prochainement. Les paiements ne sont pas encore ouverts." });
      else if (command === "/help") await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "ℹ️ <b>Commandes</b>\n/start — menu principal\n/catalogue — catalogue\n/search mot-clé — rechercher\n/favorites — mes favoris\n/request texte — demande personnalisée\n/premium — informations Premium\n/help — aide", parse_mode: "HTML" });
      else if (raw) await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Utilise /start pour ouvrir le catalogue ou /search suivi d'un mot-clé. 😊" });
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Telegram webhook error:", error?.message || error);
    return res.status(200).json({ ok: true, handled: false });
  }
}
