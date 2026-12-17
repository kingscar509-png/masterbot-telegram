import { query } from "./db";
import { randomBytes } from "crypto";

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

async function isAdmin(userId) {
  const r = await query("SELECT 1 FROM admin_users WHERE telegram_user_id=$1 AND is_active=TRUE LIMIT 1", [userId]);
  return r.rowCount > 0;
}

export async function sendStarsInvoice(token, chatId, userId, productId) {
  const found = await query("SELECT id,title,description,price_stars,access_level FROM products WHERE id=$1::uuid AND status IN ('draft','published') LIMIT 1", [productId]);
  if (!found.rowCount) throw new Error("Produit introuvable.");
  const product = found.rows[0];
  const amount = Number(product.price_stars || 0);
  if (product.access_level !== "premium" || !Number.isSafeInteger(amount) || amount < 1) {
    await telegram(token, "sendMessage", { chat_id: chatId, text: "🔒 Ce fichier est payant, mais son prix en Stars n'est pas configuré. Contacte l'administrateur." });
    return;
  }
  const payload = randomBytes(18).toString("hex");
  await query("INSERT INTO telegram_star_orders(payload,product_id,telegram_user_id,amount_stars,currency,status) VALUES($1,$2::uuid,$3,$4,'XTR','pending')", [payload, product.id, userId, amount]);
  try {
    await telegram(token, "sendInvoice", {
      chat_id: chatId,
      title: String(product.title || "Fichier numérique").slice(0, 32),
      description: String(product.description || "Accès au fichier après paiement.").slice(0, 255),
      payload,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: String(product.title || "Fichier").slice(0, 32), amount }],
      start_parameter: "masterbot_file"
    });
  } catch (error) {
    await query("DELETE FROM telegram_star_orders WHERE payload=$1 AND status='pending'", [payload]);
    throw error;
  }
}

export async function handleStarsPreCheckout(token, checkout) {
  const valid = await query(
    "SELECT o.id FROM telegram_star_orders o JOIN products p ON p.id=o.product_id WHERE o.payload=$1 AND o.telegram_user_id=$2 AND o.amount_stars=$3 AND o.currency=$4 AND o.status='pending' AND p.access_level='premium' AND p.price_stars=o.amount_stars AND p.status IN ('draft','published') AND (EXISTS(SELECT 1 FROM product_files f WHERE f.product_id=p.id AND f.telegram_chat_id IS NOT NULL AND f.telegram_message_id IS NOT NULL) OR p.content_text IS NOT NULL) LIMIT 1",
    [String(checkout.invoice_payload || ""), checkout.from.id, checkout.total_amount, checkout.currency]
  );
  await telegram(token, "answerPreCheckoutQuery", {
    pre_checkout_query_id: checkout.id,
    ok: valid.rowCount > 0,
    ...(!valid.rowCount ? { error_message: "Commande invalide ou expirée. Retourne dans le bot et demande un nouveau paiement." } : {})
  });
}

export async function handleStarsSuccessfulPayment(token, message) {
  const payment = message.successful_payment;
  const payload = String(payment?.invoice_payload || "");
  const userId = message.from?.id;
  if (!payload || !userId || payment.currency !== "XTR" || !payment.telegram_payment_charge_id) {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⚠️ Paiement reçu, mais impossible de vérifier la commande. Contacte le support avec ton reçu Telegram." });
    return true;
  }
  const claimed = await query(
    "UPDATE telegram_star_orders SET status='delivering',telegram_payment_charge_id=$5,paid_at=COALESCE(paid_at,NOW()),delivery_error=NULL WHERE payload=$1 AND telegram_user_id=$2 AND amount_stars=$3 AND currency=$4 AND status IN ('pending','paid','delivery_failed') RETURNING id,product_id",
    [payload, userId, payment.total_amount, payment.currency, payment.telegram_payment_charge_id]
  );
  if (!claimed.rowCount) {
    const existing = await query("SELECT status FROM telegram_star_orders WHERE payload=$1 AND telegram_user_id=$2 LIMIT 1", [payload, userId]);
    const status = existing.rows[0]?.status;
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: status === "delivered" ? "✅ Paiement déjà traité : fichier déjà livré." :
        status === "delivering" ? "⏳ Paiement confirmé, livraison en cours. Ne paie pas une deuxième fois." :
        "⚠️ Paiement reçu mais commande non vérifiée. Contacte le support avec ton reçu."
    });
    return true;
  }
  const order = claimed.rows[0];
  try {
    const file = await query(
      "SELECT p.content_text,pf.telegram_chat_id,pf.telegram_message_id FROM products p LEFT JOIN LATERAL(SELECT telegram_chat_id,telegram_message_id FROM product_files WHERE product_id=p.id ORDER BY sort_order,created_at LIMIT 1) pf ON TRUE WHERE p.id=$1::uuid LIMIT 1",
      [order.product_id]
    );
    if (!file.rowCount) throw new Error("Produit introuvable.");
    const item = file.rows[0];
    if (item.telegram_chat_id && item.telegram_message_id) {
      await telegram(token, "copyMessage", { chat_id: message.chat.id, from_chat_id: item.telegram_chat_id, message_id: item.telegram_message_id });
    } else if (item.content_text) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: item.content_text });
    } else {
      throw new Error("Fichier indisponible dans l'entrepôt.");
    }
  } catch (error) {
    await query("UPDATE telegram_star_orders SET status='delivery_failed',delivery_error=$2 WHERE id=$1::uuid AND status='delivering'", [order.id, String(error.message || "Erreur de livraison").slice(0, 500)]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⭐ Paiement confirmé, mais la livraison a échoué. Ne paie pas à nouveau. Contacte le support avec ton reçu." });
    return true;
  }
  await query("UPDATE telegram_star_orders SET status='delivered',delivered_at=NOW(),delivery_error=NULL WHERE id=$1::uuid AND status='delivering'", [order.id]);
  await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "✅ Paiement confirmé ! Voici ton fichier. Merci pour ton achat ⭐" });
  return true;
}

export async function handleStarsAdminMessage(token, message) {
  if (!message?.from || message.chat?.type !== "private" || !(await isAdmin(message.from.id))) return false;
  const raw = String(message.text || "").trim();
  const stateKey = "warehouse_price_input_" + message.from.id;
  if (raw.toLowerCase() === "/annuler") {
    await query("DELETE FROM bot_settings WHERE key=$1", [stateKey]);
    return false;
  }
  if (!raw.toLowerCase().startsWith("/prixstars")) {
    const pending = await query("SELECT value FROM bot_settings WHERE key=$1", [stateKey]);
    if (!pending.rowCount) return false;
    const amount = Number(raw);
    if (!/^\\d+$/.test(raw) || !Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⚠️ Envoie un nombre entier de Stars supérieur à zéro.\n\nExemple : 75\n/annuler pour abandonner." });
      return true;
    }
    let state;
    try { state = JSON.parse(pending.rows[0].value); } catch (_) { state = null; }
    if (!state?.productId) {
      await query("DELETE FROM bot_settings WHERE key=$1", [stateKey]);
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Cette modification a expiré. Ouvre de nouveau la fiche du fichier." });
      return true;
    }
    const updated = await query(
      "UPDATE products SET price_stars=$2,access_level='premium',updated_at=NOW() WHERE id=$1::uuid AND status IN ('draft','published') RETURNING title,product_code",
      [state.productId, amount]
    );
    await query("DELETE FROM bot_settings WHERE key=$1", [stateKey]);
    if (!updated.rowCount) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "❌ Fichier introuvable. Aucun prix n'a été enregistré." });
      return true;
    }
    const product = updated.rows[0];
    await telegram(token, "sendMessage", { chat_id: message.chat.id,
      text: "⭐ <b>Tarification enregistrée !</b>\n\n📄 " + String(product.title || "Fichier") +
        "\n🔐 Code : <code>" + product.product_code + "</code>\n💳 Accès : Payant\n⭐ Prix : <b>" + amount + " Stars</b>\n\nLe client devra payer ce montant avant de recevoir le fichier.",
      parse_mode: "HTML", reply_markup: { inline_keyboard: [
        [{ text: "📄 Ouvrir la fiche", callback_data: "adm_files:item:" + state.productId }],
        [{ text: "📦 Mes fichiers", callback_data: "adm_files:list" }]
      ] }
    });
    return true;
  }
  const parts = raw.split(/\s+/);
  const code = String(parts[1] || "").toUpperCase();
  const value = String(parts[2] || "").toLowerCase();
  if (!/^[A-Z0-9_-]{3,40}$/.test(code) || !value) {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Format : /prixstars CODE NOMBRE\nExemple : /prixstars A1B2C3 50" });
    return true;
  }
  if (value === "off") {
    const r = await query("UPDATE products SET price_stars=NULL,updated_at=NOW() WHERE UPPER(product_code)=$1 AND status IN ('draft','published') RETURNING title", [code]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: r.rowCount ? "✅ Prix Stars retiré. Le produit reste payant, mais aucun paiement ne sera créé tant qu'un prix n'est pas défini." : "❌ Code introuvable." });
    return true;
  }
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Le prix doit être un nombre entier de Stars supérieur à zéro." });
    return true;
  }
  const r = await query("UPDATE products SET price_stars=$2,access_level='premium',updated_at=NOW() WHERE UPPER(product_code)=$1 AND status IN ('draft','published') RETURNING title", [code, amount]);
  await telegram(token, "sendMessage", { chat_id: message.chat.id, text: r.rowCount ? "⭐ Prix configuré : " + r.rows[0].title + " — " + amount + " Stars. Le produit est maintenant payant." : "❌ Code introuvable." });
  return true;
}

export async function handleStarsAdminCallback(token, callback) {
  const data = String(callback.data || "");
  const isPriceEdit = data.startsWith("adm_files:price:");
  const isNewPaid = data.startsWith("adm_files:newpaid:");
  if (!isPriceEdit && !isNewPaid) return false;
  if (!(await isAdmin(callback.from.id))) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: callback.id, text: "Accès réservé à l'administrateur.", show_alert: true });
    return true;
  }
  await telegram(token, "answerCallbackQuery", { callback_query_id: callback.id });
  const id = data.slice(isPriceEdit ? "adm_files:price:".length : "adm_files:newpaid:".length);
  const found = await query("SELECT id,title,product_code FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
  if (found.rowCount) {
    await query(
      "INSERT INTO bot_settings(key,value,updated_at) VALUES($1,$2,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",
      ["warehouse_price_input_" + callback.from.id, JSON.stringify({ productId: id, purpose: isNewPaid ? "new" : "edit" })]
    );
    await telegram(token, "sendMessage", {
      chat_id: callback.message?.chat?.id,
      text: "⭐ <b>" + (isNewPaid ? "Définir le prix du nouveau fichier" : "Modifier le prix du fichier") + "</b>\n\n📄 " + String(found.rows[0].title || "Fichier") +
        "\n🔐 Code : <code>" + found.rows[0].product_code + "</code>\n\nEnvoie maintenant le montant en Stars.\nExemple : <code>75</code>\n\n/annuler pour abandonner.",
      parse_mode: "HTML"
    });
  } else {
    await telegram(token, "sendMessage", { chat_id: callback.message?.chat?.id, text: "❌ Fichier introuvable." });
  }
  return true;
}
