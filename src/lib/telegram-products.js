import { query } from "./db";
import { randomBytes } from "crypto";
import { sendContactOptions } from "./telegram-directory";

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

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function isAdmin(userId) {
  const r = await query("SELECT 1 FROM admin_users WHERE telegram_user_id=$1 AND is_active=TRUE LIMIT 1", [userId]);
  return r.rowCount > 0;
}

async function getSetting(key) {
  const r = await query("SELECT value FROM bot_settings WHERE key=$1", [key]);
  return r.rows[0]?.value || null;
}

async function setSetting(key, value) {
  await query(
    "INSERT INTO bot_settings(key,value,updated_at) VALUES($1,$2,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",
    [key, String(value)]
  );
}

function mediaDetails(message) {
  if (message.document) return { kind: "document", file: message.document, name: message.document.file_name || "document" };
  if (message.video) return { kind: "video", file: message.video, name: message.video.file_name || "video.mp4" };
  if (message.audio) return { kind: "audio", file: message.audio, name: message.audio.file_name || "audio" };
  if (message.animation) return { kind: "animation", file: message.animation, name: message.animation.file_name || "animation.gif" };
  if (message.voice) return { kind: "voice", file: message.voice, name: "message-vocal.ogg" };
  if (message.video_note) return { kind: "video_note", file: message.video_note, name: "video-note.mp4" };
  if (Array.isArray(message.photo) && message.photo.length) {
    const file = message.photo[message.photo.length - 1];
    return { kind: "photo", file, name: "image-" + file.file_unique_id + ".jpg" };
  }
  return null;
}

function slugify(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

async function askForTitle(token, chatId) {
  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: "Quel titre veux-tu donner à ce produit ?"
  });
}

async function publishProduct(token, draft, categoryId) {
  const storageChatId = await getSetting("storage_channel_id");
  if (!storageChatId) {
    await telegram(token, "sendMessage", {
      chat_id: draft.chat_id,
      text: "⚠️ Aucun entrepôt n'est connecté. Crée ton canal privé, ajoute-moi comme administrateur avec le droit de publier, puis transfère-moi un message de ce canal. Tu pourras ensuite renvoyer le fichier."
    });
    return;
  }

  const copied = await telegram(token, "copyMessage", {
    chat_id: storageChatId,
    from_chat_id: draft.source_chat_id,
    message_id: draft.source_message_id
  });
  let productId = null;

  try {
    const code = String(draft.product_code).toUpperCase();
    const slug = (slugify(draft.title) || "produit") + "-" + code.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const product = await query(
      `INSERT INTO products(category_id,title,slug,description,product_type,price_amount,price_currency,access_level,delivery_type,status,product_code,published_at)
       VALUES($1,$2,$3,'',$4,$5,$6,$7,'file','published',$8,NOW())
       RETURNING id`,
      [
        categoryId || null,
        draft.title,
        slug,
        draft.mime_type === "application/pdf" ? "pdf" : "other",
        draft.access_level === "premium" ? draft.price_amount : null,
        draft.price_currency || "USD",
        draft.access_level,
        code
      ]
    );

    productId = product.rows[0].id;
    await query(
      `INSERT INTO product_files(product_id,file_name,storage_key,mime_type,file_size_bytes,telegram_chat_id,telegram_message_id,telegram_file_id,file_unique_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        product.rows[0].id,
        draft.file_name,
        "telegram:" + storageChatId + ":" + copied.message_id,
        draft.mime_type || null,
        draft.file_size_bytes || null,
        storageChatId,
        copied.message_id,
        draft.telegram_file_id,
        draft.file_unique_id || null
      ]
    );

    await query("DELETE FROM admin_product_drafts WHERE telegram_user_id=$1", [draft.telegram_user_id]);
    await telegram(token, "sendMessage", {
      chat_id: draft.chat_id,
      text: "✅ <b>Produit publié !</b>\n\n📦 " + escapeHtml(draft.title) +
        "\n🏷️ Code : <code>" + escapeHtml(code) + "</code>\n" +
        (draft.access_level === "premium" ? "💳 Prix : " + draft.price_amount + " " + draft.price_currency : "🆓 Gratuit") +
        "\n\nLe fichier est maintenant rangé dans ton canal privé et disponible dans le catalogue.",
      parse_mode: "HTML"
    });
  } catch (error) {
    if (productId) { try { await query("DELETE FROM products WHERE id=$1", [productId]); } catch (_) {} }
    try { await telegram(token, "deleteMessage", { chat_id: storageChatId, message_id: copied.message_id }); } catch (_) {}
    throw error;
  }
}

export async function handleAdminMessage(token, message) {
  if (!message?.from || message.chat?.type !== "private") return false;
  if (!(await isAdmin(message.from.id))) return false;

  const origin = message.forward_origin;
  const forwardedChannelId = origin?.type === "channel" ? origin.chat?.id :
    (message.forward_from_chat?.type === "channel" ? message.forward_from_chat.id : null);

  if (forwardedChannelId) {
    await setSetting("storage_channel_id", forwardedChannelId);
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "✅ Entrepôt connecté ! Le canal privé est maintenant enregistré. Vérifie que je suis administrateur et que je peux y publier des messages."
    });
    return true;
  }

  const raw = String(message.text || "").trim();
  if (raw.toLowerCase() === "/annuler") {
    await query("DELETE FROM admin_product_drafts WHERE telegram_user_id=$1", [message.from.id]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Ajout de produit annulé." });
    return true;
  }

  if (message.media_group_id) {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Envoie les fichiers un par un, pas sous forme d’album, pour attribuer un code différent à chacun." });
    return true;
  }

  const media = mediaDetails(message);
  if (media) {
    const storage = await getSetting("storage_channel_id");
    if (!storage) {
      await telegram(token, "sendMessage", {
        chat_id: message.chat.id,
        text: "Avant d'ajouter un fichier, connecte ton canal privé : ajoute-moi comme administrateur avec le droit de publier, puis transfère-moi un message provenant de ce canal."
      });
      return true;
    }
    await query(
      `INSERT INTO admin_product_drafts(telegram_user_id,chat_id,source_chat_id,source_message_id,file_kind,file_name,mime_type,file_size_bytes,telegram_file_id,file_unique_id,state)
       VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,'awaiting_code')
       ON CONFLICT(telegram_user_id) DO UPDATE SET
         chat_id=EXCLUDED.chat_id,source_chat_id=EXCLUDED.source_chat_id,source_message_id=EXCLUDED.source_message_id,
         file_kind=EXCLUDED.file_kind,file_name=EXCLUDED.file_name,mime_type=EXCLUDED.mime_type,
         file_size_bytes=EXCLUDED.file_size_bytes,telegram_file_id=EXCLUDED.telegram_file_id,
         file_unique_id=EXCLUDED.file_unique_id,product_code=NULL,access_level=NULL,price_amount=NULL,
         price_currency='USD',title=NULL,category_id=NULL,state='awaiting_code',updated_at=NOW()`,
      [message.from.id, message.chat.id, message.message_id, media.kind, media.name,
        media.file.mime_type || null, media.file.file_size || null, media.file.file_id, media.file.file_unique_id || null]
    );
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "📥 Fichier reçu : <b>" + escapeHtml(media.name) + "</b>\n\nEnvoie <code>AUTO</code> pour générer un code sécurisé aléatoire (recommandé), ou saisis ton propre code.\n\nEnvoie /annuler pour interrompre.",
      parse_mode: "HTML"
    });
    return true;
  }

  const draftResult = await query("SELECT * FROM admin_product_drafts WHERE telegram_user_id=$1", [message.from.id]);
  if (!draftResult.rowCount || !raw) return false;
  const draft = draftResult.rows[0];

  if (draft.state === "awaiting_code") {
    const code = raw.toUpperCase() === "AUTO" ? randomBytes(6).toString("hex").toUpperCase() : raw.toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Code invalide. Utilise 3 à 40 caractères : lettres, chiffres, tiret ou underscore." });
      return true;
    }
    const duplicate = await query("SELECT 1 FROM products WHERE UPPER(product_code)=$1 LIMIT 1", [code]);
    if (duplicate.rowCount) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Ce code existe déjà. Choisis un autre code." });
      return true;
    }
    await query("UPDATE admin_product_drafts SET product_code=$2,state='awaiting_access',updated_at=NOW() WHERE telegram_user_id=$1", [message.from.id, code]);
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "Le code <code>" + escapeHtml(code) + "</code> est disponible.\n\nCe produit est-il gratuit ou payant ?",
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[
        { text: "🆓 Gratuit", callback_data: "adm_access:free" },
        { text: "💳 Payant", callback_data: "adm_access:paid" }
      ]] }
    });
    return true;
  }

  if (draft.state === "awaiting_price") {
    const match = raw.match(/^(\d+(?:[.,]\d{1,2})?)\s*(USD|HTG|EUR)?$/i);
    if (!match || Number(match[1].replace(",", ".")) <= 0) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Indique un prix valide, par exemple : 5 USD ou 700 HTG." });
      return true;
    }
    const amount = Number(match[1].replace(",", "."));
    const currency = (match[2] || "USD").toUpperCase();
    await query("UPDATE admin_product_drafts SET price_amount=$2,price_currency=$3,state='awaiting_title',updated_at=NOW() WHERE telegram_user_id=$1", [message.from.id, amount, currency]);
    await askForTitle(token, message.chat.id);
    return true;
  }

  if (draft.state === "awaiting_title") {
    if (raw.length < 2 || raw.length > 180) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Le titre doit contenir entre 2 et 180 caractères." });
      return true;
    }
    await query("UPDATE admin_product_drafts SET title=$2,state='awaiting_category',updated_at=NOW() WHERE telegram_user_id=$1", [message.from.id, raw]);
    const categories = await query("SELECT id,name,emoji FROM categories WHERE is_active=TRUE ORDER BY sort_order,name LIMIT 30");
    const rows = categories.rows.map(c => [{ text: (c.emoji || "📁") + " " + c.name, callback_data: "adm_cat:" + c.id }]);
    rows.push([{ text: "Sans catégorie", callback_data: "adm_cat:none" }]);
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "Dans quelle catégorie veux-tu classer ce produit ?",
      reply_markup: { inline_keyboard: rows }
    });
    return true;
  }

  return false;
}

export async function handleAdminCallback(token, q) {
  const data = String(q.data || "");
  if (!data.startsWith("adm_access:") && !data.startsWith("adm_cat:")) return false;
  if (!(await isAdmin(q.from.id))) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Accès refusé.", show_alert: true });
    return true;
  }
  await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
  const draftResult = await query("SELECT * FROM admin_product_drafts WHERE telegram_user_id=$1", [q.from.id]);
  if (!draftResult.rowCount) {
    await telegram(token, "sendMessage", { chat_id: q.message.chat.id, text: "Aucun ajout de produit en cours. Envoie d'abord un fichier." });
    return true;
  }
  const draft = draftResult.rows[0];

  if (data === "adm_access:free" || data === "adm_access:paid") {
    const access = data.endsWith(":paid") ? "premium" : "free";
    if (access === "paid") {
      await query("UPDATE admin_product_drafts SET access_level='premium',state='awaiting_price',price_amount=NULL,updated_at=NOW() WHERE telegram_user_id=$1", [q.from.id]);
      await telegram(token, "sendMessage", { chat_id: q.message.chat.id, text: "Quel est le prix ?\nExemples : 5 USD ou 700 HTG." });
    } else {
      await query("UPDATE admin_product_drafts SET access_level='free',price_amount=NULL,state='awaiting_title',updated_at=NOW() WHERE telegram_user_id=$1", [q.from.id]);
      await askForTitle(token, q.message.chat.id);
    }
    return true;
  }

  if (data.startsWith("adm_cat:")) {
    if (draft.state !== "awaiting_category") {
      await telegram(token, "sendMessage", { chat_id: q.message.chat.id, text: "Termine d'abord les informations du produit." });
      return true;
    }
    const categoryId = data.slice("adm_cat:".length) === "none" ? null : data.slice("adm_cat:".length);
    if (categoryId) {
      const category = await query("SELECT id FROM categories WHERE id=$1 AND is_active=TRUE", [categoryId]);
      if (!category.rowCount) {
        await telegram(token, "sendMessage", { chat_id: q.message.chat.id, text: "Catégorie introuvable. Recommence l'ajout." });
        return true;
      }
    }
    try {
      await publishProduct(token, draft, categoryId);
    } catch (error) {
      await telegram(token, "sendMessage", { chat_id: q.message.chat.id, text: "❌ Impossible d’enregistrer ce produit. Vérifie que je suis administrateur de l’entrepôt avec le droit de publier, puis réessaie. Détail : " + String(error.message || "erreur Telegram").slice(0, 250) });
    }
    return true;
  }
  return false;
}

export async function deliverProductById(token, chatId, productId) {
  const result = await query(
    `SELECT p.id,p.title,p.access_level,p.price_amount,p.price_currency,p.content_text,p.product_code,
            pf.telegram_chat_id,pf.telegram_message_id,pf.file_name
     FROM products p LEFT JOIN LATERAL (
       SELECT telegram_chat_id,telegram_message_id,file_name FROM product_files
       WHERE product_id=p.id ORDER BY sort_order,created_at LIMIT 1
     ) pf ON TRUE
     WHERE p.id=$1 AND p.status='published'`,
    [productId]
  );
  if (!result.rowCount) throw new Error("Produit introuvable ou indisponible.");
  const p = result.rows[0];
  if (p.access_level === "premium") {
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text: "🔒 <b>" + escapeHtml(p.title) + "</b>\n" +
        "Prix : " + (p.price_amount === null ? "à confirmer" : p.price_amount + " " + p.price_currency) +
        "\n\nLe paiement intégré est en préparation. Aucun paiement n'est encore demandé et le fichier reste verrouillé.",
      parse_mode: "HTML"
    });
    return;
  }
  if (p.telegram_chat_id && p.telegram_message_id) {
    await telegram(token, "copyMessage", {
      chat_id: chatId,
      from_chat_id: p.telegram_chat_id,
      message_id: p.telegram_message_id
    });
    return;
  }
  if (p.content_text) {
    await telegram(token, "sendMessage", { chat_id: chatId, text: p.content_text });
    return;
  }
  throw new Error("Le fichier de ce produit n'est pas encore disponible.");
}

export async function deliverProductCode(token, message, raw) {
  const code = String(raw || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return false;
  const limit = await query(
    `INSERT INTO bot_rate_limits(telegram_user_id,window_started_at,attempts,updated_at)
     VALUES($1,NOW(),1,NOW())
     ON CONFLICT(telegram_user_id) DO UPDATE SET
       attempts=CASE WHEN bot_rate_limits.blocked_until > NOW() THEN bot_rate_limits.attempts
                     WHEN bot_rate_limits.window_started_at < NOW()-INTERVAL '60 seconds' THEN 1
                     ELSE bot_rate_limits.attempts+1 END,
       window_started_at=CASE WHEN bot_rate_limits.blocked_until > NOW() THEN bot_rate_limits.window_started_at
                              WHEN bot_rate_limits.window_started_at < NOW()-INTERVAL '60 seconds' THEN NOW()
                              ELSE bot_rate_limits.window_started_at END,
       blocked_until=CASE WHEN bot_rate_limits.blocked_until > NOW() THEN bot_rate_limits.blocked_until
                          WHEN bot_rate_limits.window_started_at < NOW()-INTERVAL '60 seconds' THEN NULL
                          WHEN bot_rate_limits.attempts+1 >= 8 THEN NOW()+INTERVAL '10 minutes'
                          ELSE NULL END,
       updated_at=NOW()
     RETURNING attempts,blocked_until`,
    [message.from.id]
  );
  if (limit.rows[0]?.blocked_until && new Date(limit.rows[0].blocked_until).getTime() > Date.now()) {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "🛡️ Trop de tentatives rapprochées. L'accès par code est temporairement limité pour protéger les fichiers. Réessaie dans environ 10 minutes." });
    return true;
  }
  const unavailableMessage = "❌ <b>Fichier introuvable</b>\\n\\nLe code est peut-être incorrect, ou le fichier a été supprimé de l'entrepôt ou n'est plus disponible. Vérifie le code dans la description de la publication.\\n\\nSi le problème persiste, contacte-nous pour obtenir de l'aide.";
  const result = await query("SELECT id FROM products WHERE UPPER(product_code)=$1 AND status='published' LIMIT 1", [code]);
  if (!result.rowCount) {
    await sendContactOptions(token, message.chat.id, unavailableMessage);
    return true;
  }
  try {
    await deliverProductById(token, message.chat.id, result.rows[0].id);
  } catch (error) {
    console.error("Product file delivery failed for code", code, error?.message || error);
    await query(
      `INSERT INTO product_delivery_issues(product_id,product_code,telegram_user_id,failure_type,error_message)
       VALUES($1,$2,$3,'telegram_delivery',$4)
       ON CONFLICT(product_code,failure_type) DO UPDATE SET
         product_id=EXCLUDED.product_id,telegram_user_id=EXCLUDED.telegram_user_id,
         error_message=EXCLUDED.error_message,occurrences=product_delivery_issues.occurrences+1,
         last_seen=NOW(),resolved_at=NULL`,
      [result.rows[0].id, code, message.from?.id || null, String(error?.message || "Erreur Telegram").slice(0, 500)]
    );
    await sendContactOptions(token, message.chat.id, unavailableMessage);
  }
  return true;
}
