import { query } from "./db";
import { randomBytes } from "crypto";
import { sendContactOptions } from "./telegram-directory";
import { sendStarsInvoice } from "./telegram-stars";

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


async function makeUniqueCode() {
  for (let i = 0; i < 8; i++) {
    const code = randomBytes(6).toString("hex").toUpperCase();
    const exists = await query("SELECT 1 FROM products WHERE UPPER(product_code)=$1 LIMIT 1", [code]);
    if (!exists.rowCount) return code;
  }
  throw new Error("Impossible de générer un code unique. Réessaie.");
}

async function getActiveBatch(adminId) {
  const r = await query(
    "SELECT id,access_level,price_stars,chat_id,in_flight,last_file_at FROM admin_product_batches WHERE telegram_user_id=$1 AND status='collecting' ORDER BY created_at DESC LIMIT 1",
    [adminId]
  );
  return r.rows[0] || null;
}

async function reserveBatchFile(adminId) {
  const r = await query(
    `UPDATE admin_product_batches
     SET in_flight=in_flight+1,last_file_at=NOW()
     WHERE id=(SELECT id FROM admin_product_batches WHERE telegram_user_id=$1 AND status='collecting' ORDER BY created_at DESC LIMIT 1)
       AND status='collecting'
     RETURNING id,access_level,price_stars,chat_id`,
    [adminId]
  );
  return r.rows[0] || null;
}

async function releaseBatchFile(batchId) {
  await query(
    "UPDATE admin_product_batches SET in_flight=GREATEST(0,in_flight-1) WHERE id=$1::uuid",
    [batchId]
  );
}

async function finishBatchWhenIdle(adminId) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const active = await getActiveBatch(adminId);
    if (!active) return null;
    const idle = Number(active.in_flight || 0) === 0 &&
      (!active.last_file_at || Date.now() - new Date(active.last_file_at).getTime() >= 3000);
    if (idle) {
      const closed = await query(
        `UPDATE admin_product_batches SET status='completed',completed_at=NOW()
         WHERE id=$1::uuid AND status='collecting' AND in_flight=0
           AND (last_file_at IS NULL OR last_file_at < NOW()-INTERVAL '3 seconds')
         RETURNING id`,
        [active.id]
      );
      if (closed.rowCount) return active.id;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}

async function sendBatchSummary(token, chatId, batchId) {
  const batchResult = await query(
    "SELECT access_level,price_stars FROM admin_product_batches WHERE id=$1::uuid",
    [batchId]
  );
  if (!batchResult.rowCount) return;
  const batch = batchResult.rows[0];
  const files = await query(
    "SELECT title,product_code FROM products WHERE batch_id=$1::uuid ORDER BY created_at,id",
    [batchId]
  );
  if (!files.rowCount) {
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text: "📦 <b>Lot terminé</b>\n\nAucun fichier n'a été ajouté à ce lot.",
      parse_mode: "HTML"
    });
    return;
  }

  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: "✅ <b>Lot terminé : " + files.rowCount + " produit(s)</b>\n\n" +
      "Je t'envoie maintenant une fiche séparée pour chaque produit. " +
      "Le nom et le code correspondant seront toujours ensemble : tu pourras copier chaque fiche dans ta vitrine.\n\n" +
      "🔐 Accès : <b>" + (batch.access_level === "premium" ? "Payant" : "Gratuit") + "</b>" +
      (batch.access_level === "premium" ? "\n⭐ Prix commun : <b>" + batch.price_stars + " Stars par fichier</b>" : ""),
    parse_mode: "HTML"
  });

  for (let i = 0; i < files.rows.length; i++) {
    const file = files.rows[i];
    const text = "📦 <b>PRODUIT " + (i + 1) + " / " + files.rowCount + "</b>\n\n" +
      "📄 <b>" + escapeHtml(file.title) + "</b>\n" +
      "🔑 Code : <code>" + escapeHtml(file.product_code) + "</code>\n" +
      "🔐 Accès : <b>" + (batch.access_level === "premium" ? "Payant" : "Gratuit") + "</b>" +
      (batch.access_level === "premium" ? "\n⭐ Prix : <b>" + batch.price_stars + " Stars</b>" : "") +
      "\n\n<i>Cette fiche correspond uniquement à ce produit.</i>";
    const copyText = "📄 " + file.title + "\n🔑 Code : " + file.product_code +
      "\n🔐 Accès : " + (batch.access_level === "premium" ? "Payant" : "Gratuit") +
      (batch.access_level === "premium" ? "\n⭐ Prix : " + batch.price_stars + " Stars" : "");
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "📋 Copier la fiche", copy_text: { text: copyText } }]] }
    });
  }
}
async function startProductBatch(token, chatId, adminId, accessLevel, priceStars = null) {
  const storageChatId = await getSetting("storage_channel_id");
  if (!storageChatId) {
    await telegram(token, "sendMessage", { chat_id: chatId, text: "⚠️ Aucun entrepôt n'est connecté. Configure-le avant de créer un lot avec /connecterentrepot." });
    return;
  }
  const existing = await getActiveBatch(adminId);
  if (existing) {
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text: "⚠️ Tu as déjà un lot en cours. Envoie tes fichiers, puis utilise /terminerlot pour recevoir le récapitulatif ou /annulerlot pour fermer le lot."
    });
    return;
  }
  const created = await query(
    "INSERT INTO admin_product_batches(telegram_user_id,chat_id,access_level,price_stars,status) VALUES($1,$2,$3,$4,'collecting') RETURNING id",
    [adminId, chatId, accessLevel, priceStars]
  );
  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: "✅ <b>Lot prêt !</b>\n\n" +
      "📁 Accès : <b>" + (accessLevel === "premium" ? "Payant" : "Gratuit") + "</b>\n" +
      (accessLevel === "premium" ? "⭐ Prix commun : <b>" + priceStars + " Stars par fichier</b>\n" : "") +
      "\nEnvoie maintenant tous les fichiers, seuls ou en albums. Chaque fichier sera automatiquement transféré dans l'entrepôt et recevra son propre code.\n\n" +
      "Quand tu as terminé, envoie /terminerlot. Pour fermer le lot sans récapitulatif, envoie /annulerlot.",
    parse_mode: "HTML"
  });
}

async function saveWarehouseFile(token, message, media, batch = null) {
  const storageChatId = await getSetting("storage_channel_id");
  if (!storageChatId) {
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "⚠️ Aucun entrepôt n'est connecté. Utilise /connecterentrepot, puis transfère un message provenant de ton canal privé. Ensuite, envoie-moi les fichiers normalement ou transfère-les directement."
    });
    return;
  }

  const code = await makeUniqueCode();
  const copied = await telegram(token, "copyMessage", {
    chat_id: storageChatId,
    from_chat_id: message.chat.id,
    message_id: message.message_id
  });
  let productId = null;
  try {
    const title = String(media.name || "Fichier").slice(0, 180);
    const slug = (slugify(title) || "fichier") + "-" + code.toLowerCase();
    const product = await query(
      `INSERT INTO products(title,slug,description,product_type,price_amount,price_currency,access_level,delivery_type,status,product_code,batch_id,price_stars)
       VALUES($1,$2,'',$3,NULL,'USD',$4,'file','draft',$5,$6,$7) RETURNING id`,
      [title, slug, media.file.mime_type === "application/pdf" ? "pdf" : "other",
       batch?.access_level || "free", code, batch?.id || null, batch?.price_stars || null]
    );
    productId = product.rows[0].id;
    await query(
      `INSERT INTO product_files(product_id,file_name,storage_key,mime_type,file_size_bytes,telegram_chat_id,telegram_message_id,telegram_file_id,file_unique_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [productId, title, "telegram:" + storageChatId + ":" + copied.message_id,
       media.file.mime_type || null, media.file.file_size || null, storageChatId,
       copied.message_id, media.file.file_id, media.file.file_unique_id || null]
    );
    if (batch) return { productId, code, title };
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "✅ <b>Fichier enregistré dans l'entrepôt !</b>\n\n📄 " + escapeHtml(title) +
        "\n\n💳 <b>Choisis le mode d'accès :</b>\n\n" +
        "🟢 Gratuit : le client reçoit le fichier directement avec son code.\n" +
        "⭐ Payant : le client paie en Stars avant de recevoir le fichier.",
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [
        [{ text: "🟢 Enregistrer comme gratuit", callback_data: "adm_files:newfree:" + productId }],
        [{ text: "⭐ Enregistrer comme payant", callback_data: "adm_files:price:" + productId }],
        [{ text: "📄 Ouvrir la fiche du fichier", callback_data: "adm_files:item:" + productId }],
        [{ text: "📦 Voir mes fichiers", callback_data: "adm_files:list" }]
      ] }
    });
    return { productId, code, title };
  } catch (error) {
    if (productId) { try { await query("DELETE FROM products WHERE id=$1", [productId]); } catch (_) {} }
    try { await telegram(token, "deleteMessage", { chat_id: storageChatId, message_id: copied.message_id }); } catch (_) {}
    throw error;
  }
}

async function showStoredFiles(token, chatId, term = "") {
  const search = String(term || "").trim().slice(0, 60);
  const result = await query(
    `SELECT p.id,p.title,p.product_code,p.access_level,p.price_stars,p.created_at,pf.file_name
     FROM products p JOIN product_files pf ON pf.product_id=p.id
     WHERE p.status IN ('draft','published') AND ($1='' OR p.title ILIKE $2 OR pf.file_name ILIKE $2 OR p.product_code ILIKE $2)
     ORDER BY p.created_at DESC LIMIT 15`,
    [search, "%" + search + "%"]
  );
  const rows = result.rows.map(item => [{
    text: ((item.access_level === "premium" ? "🔒 " : "🟢 ") + item.file_name + " · " + item.product_code + (item.price_stars ? " · ⭐" + item.price_stars : "")).slice(0, 64),
    callback_data: "adm_files:item:" + item.id
  }]);
  rows.push([{ text: "🔎 Rechercher un fichier", callback_data: "adm_files:search" }]);
  rows.push([{ text: "➕ Ajouter un fichier", callback_data: "adm_files:add" }]);
  rows.push([{ text: "⬅️ Administration", callback_data: "adm_dir:back" }]);
  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: (result.rowCount ? "📦 <b>Entrepôt — fichiers stockés</b>\n\n" + result.rowCount + " fichier(s) affiché(s)." :
      "📦 <b>Entrepôt vide</b>\n\nAucun fichier correspondant. Envoie un fichier au bot pour l'ajouter.") +
      (search ? "\nRecherche : " + escapeHtml(search) : ""),
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: rows }
  });
}

export async function handleAdminMessage(token, message) {
  if (!message?.from || message.chat?.type !== "private" || !(await isAdmin(message.from.id))) return false;

  const origin = message.forward_origin;
  const forwardedChannelId = origin?.type === "channel" ? origin.chat?.id :
    (message.forward_from_chat?.type === "channel" ? message.forward_from_chat.id : null);
  const raw = String(message.text || "").trim();

  if (raw.toLowerCase() === "/ajouterlot") {
    const active = await getActiveBatch(message.from.id);
    if (active) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⚠️ Un lot est déjà en cours. Termine-le avec /terminerlot ou ferme-le avec /annulerlot." });
    } else {
      await telegram(token, "sendMessage", {
        chat_id: message.chat.id,
        text: "📦 <b>Créer un lot de fichiers</b>\n\nTous les fichiers de ce lot auront le même mode d'accès. Si le lot est payant, ils auront tous le même prix en Stars.",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [
          [{ text: "🟢 Lot gratuit", callback_data: "adm_batch:free" }],
          [{ text: "⭐ Lot payant", callback_data: "adm_batch:paid" }]
        ] }
      });
    }
    return true;
  }

  if (raw.toLowerCase() === "/terminerlot") {
    const active = await getActiveBatch(message.from.id);
    if (!active) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Aucun lot n'est en cours. Envoie /ajouterlot pour commencer." });
    } else {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⏳ Je termine le lot et vérifie que tous les fichiers reçus sont bien enregistrés..." });
      const completedId = await finishBatchWhenIdle(message.from.id);
      if (completedId === false) {
        await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "⚠️ Certains fichiers sont encore en cours de transfert. Le lot reste ouvert. Attends quelques secondes puis renvoie /terminerlot." });
      } else if (completedId) {
        await sendBatchSummary(token, message.chat.id, completedId);
      } else {
        await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Aucun lot n'est en cours." });
      }
    }
    return true;
  }

  if (raw.toLowerCase() === "/annulerlot") {
    const active = await getActiveBatch(message.from.id);
    if (!active) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Aucun lot n'est en cours." });
    } else {
      await query("UPDATE admin_product_batches SET status='cancelled',completed_at=NOW() WHERE id=$1::uuid AND status='collecting'", [active.id]);
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Lot fermé. Les fichiers déjà enregistrés restent dans ton entrepôt et sont visibles dans /mesfichiers." });
    }
    return true;
  }

  const pendingBatchPrice = await getSetting("product_batch_price_pending_" + message.from.id);
  if (pendingBatchPrice === "1") {
    if (raw.toLowerCase() === "/annuler") {
      await setSetting("product_batch_price_pending_" + message.from.id, "0");
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Création du lot annulée." });
      return true;
    }
    const price = Number(raw);
    if (!Number.isInteger(price) || price < 1 || price > 1000000) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Envoie un prix entier en Telegram Stars, par exemple : 50. Ou /annuler pour quitter." });
      return true;
    }
    await setSetting("product_batch_price_pending_" + message.from.id, "0");
    await startProductBatch(token, message.chat.id, message.from.id, "premium", price);
    return true;
  }

  if (raw.toLowerCase() === "/connecterentrepot") {
    await setSetting("warehouse_connection_pending_" + message.from.id, "1");
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "📦 Mode connexion activé. Transfère-moi maintenant un message provenant du canal privé que tu veux utiliser comme entrepôt. Seul ce transfert servira à configurer l'entrepôt. Pour ajouter un fichier, transfère-le ou envoie-le sans lancer cette commande."
    });
    return true;
  }

  const connectionPending = await getSetting("warehouse_connection_pending_" + message.from.id);
  if (connectionPending === "1" && raw.toLowerCase() === "/annuler") {
    await setSetting("warehouse_connection_pending_" + message.from.id, "0");
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Connexion de l'entrepôt annulée." });
    return true;
  }
  if (connectionPending === "1") {
    if (forwardedChannelId) {
      await setSetting("storage_channel_id", forwardedChannelId);
      await setSetting("warehouse_connection_pending_" + message.from.id, "0");
      await telegram(token, "sendMessage", {
        chat_id: message.chat.id,
        text: "✅ Entrepôt connecté ! Je peux maintenant y ranger tes fichiers. Vérifie que je suis administrateur et que je peux publier."
      });
      return true;
    }
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "⚠️ J'attends un message transféré depuis le canal privé qui doit devenir ton entrepôt. Aucun fichier n'a été enregistré. Envoie /annuler pour quitter ce mode."
    });
    return true;
  }
  if (raw.toLowerCase() === "/help" || raw.toLowerCase() === "/aide" || raw.toLowerCase() === "/commandes") {
    await telegram(token, "sendMessage", {
      chat_id: message.chat.id,
      text: "🛠️ <b>Masterbot — Centre d'aide administrateur</b>\n\n📦 <b>Entrepôt de fichiers</b>\n• Ajouter un fichier seul : envoie ou transfère un fichier\n• Ajouter plusieurs fichiers : /ajouterlot, puis /terminerlot\n• Annuler un lot : /annulerlot\n• Parcourir : /mesfichiers\n• Rechercher : /chercherfichier mot-clé\n• Connecter/changer d'entrepôt : bouton ci-dessous\n• Renommer : /renommerfichier CODE Nouveau titre\n• Description : /descriptionfichier CODE texte\n• Prix Stars : /prixstars CODE NOMBRE\n• Annuler une opération : /annuler\n\n💳 <b>Fichiers payants</b>\nChoisis Gratuit ou Payant à l'ajout. Les fichiers payants peuvent être tarifés en Stars et sont livrés après paiement.\n\n🌐 <b>Annuaire</b>\nLe menu d'administration permet de gérer canaux, groupes, sites utiles et contacts clients.\n\n👥 <b>Pour les utilisateurs</b>\n/start ou /menu — menu principal\n/recherche mot-clé — chercher une ressource\nEnvoyer un code fichier — récupérer un fichier gratuit ou acheter un fichier payant\n/paysupport — assistance paiement",
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [
        [{ text: "📦 Voir mes fichiers", callback_data: "adm_files:list" }],
        [{ text: "➕ Ajouter un fichier", callback_data: "adm_files:add" }],
        [{ text: "🔧 Configurer / changer l'entrepôt", callback_data: "adm_files:connectwarehouse" }],
        [{ text: "🌐 Gestion de l'annuaire", callback_data: "adm_dir:back" }]
      ] }
    });
    return true;
  }

  if (raw.toLowerCase() === "/annuler") {
    await query("DELETE FROM admin_product_drafts WHERE telegram_user_id=$1", [message.from.id]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Opération annulée. Le mode de connexion de l’entrepôt est désactivé." });
    return true;
  }
  if (raw === "/mesfichiers") {
    await showStoredFiles(token, message.chat.id);
    return true;
  }
  if (raw.toLowerCase().startsWith("/chercherfichier")) {
    await showStoredFiles(token, message.chat.id, raw.split(/\s+/).slice(1).join(" "));
    return true;
  }
  if (raw.toLowerCase() === "/aideentrepot") {
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text:
      "📦 <b>Commandes de l'entrepôt</b>\n\n/ajouterlot — démarrer un lot gratuit ou payant\n/terminerlot — terminer le lot et recevoir tous les noms + codes\n/annulerlot — fermer le lot en cours\n/mesfichiers — afficher les fichiers\n/chercherfichier mot-clé — rechercher\n/renommerfichier CODE nouveau titre — modifier le titre\n/descriptionfichier CODE texte — modifier la description\n/prixstars CODE NOMBRE — définir le prix en Stars\n/connecterentrepot — choisir ou changer l’entrepôt (puis transférer un message de ce canal)\n/annuler — annuler une opération en attente\n\nDans un lot, tous les fichiers partagent le même accès et, si payant, le même prix en Stars. Envoie les fichiers seuls ou en albums. Chaque fichier reçoit son propre code. Les produits payants sont livrés après confirmation du paiement. Masterbot ne publie rien dans ta vitrine.",
      parse_mode: "HTML"
    });
    return true;
  }
  if (raw.toLowerCase().startsWith("/renommerfichier ")) {
    const parts = raw.split(/\s+/);
    const code = String(parts[1] || "").toUpperCase();
    const title = parts.slice(2).join(" ").trim().slice(0, 120);
    if (!/^[A-Z0-9_-]{3,40}$/.test(code) || title.length < 2) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Format : /renommerfichier CODE Nouveau titre" });
      return true;
    }
    const changed = await query("UPDATE products SET title=$2,updated_at=NOW() WHERE UPPER(product_code)=$1 AND status IN ('draft','published') RETURNING id", [code, title]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: changed.rowCount ? "✅ Titre mis à jour." : "❌ Code gratuit introuvable." });
    return true;
  }
  if (raw.toLowerCase().startsWith("/descriptionfichier ")) {
    const parts = raw.split(/\s+/);
    const code = String(parts[1] || "").toUpperCase();
    const description = parts.slice(2).join(" ").trim().slice(0, 1000);
    if (!/^[A-Z0-9_-]{3,40}$/.test(code) || !description) {
      await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Format : /descriptionfichier CODE Description du fichier" });
      return true;
    }
    const changed = await query("UPDATE products SET description=$2,updated_at=NOW() WHERE UPPER(product_code)=$1 AND status IN ('draft','published') RETURNING id", [code, description === "-" ? "" : description]);
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: changed.rowCount ? "✅ Description mise à jour." : "❌ Code gratuit introuvable." });
    return true;
  }

  const media = mediaDetails(message);
  if (media) {
    let reservedBatch = null;
    try {
      reservedBatch = await reserveBatchFile(message.from.id);
      await saveWarehouseFile(token, message, media, reservedBatch);
    } catch (error) {
      await telegram(token, "sendMessage", {
        chat_id: message.chat.id,
        text: "❌ Impossible d'enregistrer ce fichier. Vérifie les droits du bot dans l'entrepôt. Détail : " + String(error.message || "erreur Telegram").slice(0, 220)
      });
    } finally {
      if (reservedBatch?.id) {
        try { await releaseBatchFile(reservedBatch.id); }
        catch (error) { console.error("Batch intake counter release failed:", error?.message || error); }
      }
    }
    return true;
  }
  return false;
}

export async function handleAdminCallback(token, q) {
  const data = String(q.data || "");
  if (!data.startsWith("adm_files:") && !data.startsWith("adm_batch:")) return false;
  if (!(await isAdmin(q.from.id))) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Accès réservé à l'administrateur.", show_alert: true });
    return true;
  }
  await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
  const chatId = q.message?.chat?.id;
  if (data === "adm_batch:free") {
    await startProductBatch(token, chatId, q.from.id, "free", null);
  } else if (data === "adm_batch:paid") {
    await setSetting("product_batch_price_pending_" + q.from.id, "1");
    await telegram(token, "sendMessage", { chat_id: chatId, text: "⭐ Quel prix veux-tu appliquer à chaque fichier de ce lot ?\n\nEnvoie un nombre entier de Stars, par exemple : 50.\n/annuler pour quitter." });
  } else if (data === "adm_files:list") {
    await showStoredFiles(token, chatId);
  } else if (data === "adm_files:add") {
    await telegram(token, "sendMessage", { chat_id: chatId, text: "📤 Envoie-moi ou transfère maintenant le fichier à stocker. Je vais le ranger dans l'entrepôt et générer son code automatiquement.\n\nPour changer d’entrepôt, utilise le bouton « Configurer / changer l'entrepôt » dans /aide.\n/annuler pour interrompre." });
  } else if (data === "adm_files:connectwarehouse") {
    await setSetting("warehouse_connection_pending_" + q.from.id, "1");
    await telegram(token, "sendMessage", { chat_id: chatId, text: "📦 <b>Connexion de l'entrepôt</b>\n\nTransfère-moi maintenant un message provenant du canal privé que tu veux utiliser comme entrepôt. Seul ce transfert servira à le configurer.\n\nLes autres messages transférés seront traités comme des fichiers à enregistrer.\n/annuler pour quitter ce mode.", parse_mode: "HTML" });
  } else if (data === "adm_files:search") {
    await telegram(token, "sendMessage", { chat_id: chatId, text: "🔎 Envoie /chercherfichier suivi du nom ou du code.\nExemple : /chercherfichier guide agronomie" });
  } else if (data.startsWith("adm_files:item:")) {
    const id = data.slice("adm_files:item:".length);
    const found = await query(
      `SELECT p.id,p.title,p.description,p.product_type,p.access_level,p.price_stars,p.product_code,p.created_at,
              pf.file_name,pf.mime_type,pf.file_size_bytes,pf.telegram_chat_id,pf.telegram_message_id
       FROM products p JOIN product_files pf ON pf.product_id=p.id
       WHERE p.id=$1::uuid AND p.status IN ('draft','published') LIMIT 1`, [id]
    );
    if (found.rowCount) {
      const f = found.rows[0];
      const isPaid = f.access_level === "premium";
      await telegram(token, "sendMessage", {
        chat_id: chatId,
        text: "📄 <b>" + escapeHtml(f.title || f.file_name) + "</b>\n" +
          "📁 Fichier : " + escapeHtml(f.file_name) + "\n" +
          (isPaid ? "🔒 Accès : Payant\n" + (f.price_stars ? "⭐ Prix : " + f.price_stars + " Stars\n" : "⚠️ Prix Stars non configuré\n") : "🟢 Accès : Gratuit\n") +
          "🧾 Format : " + escapeHtml(f.mime_type || f.product_type || "Fichier") + "\n" +
          "📦 Taille : " + (f.file_size_bytes ? (Math.max(1, Math.round(Number(f.file_size_bytes) / 1024)) + " Ko") : "Non renseignée") + "\n\n" +
          "Code : <code>" + escapeHtml(f.product_code) + "</code>\n" +
          "Description : " + escapeHtml(f.description || "Aucune description") + "\n\n" +
          "Le code est à copier manuellement dans ta vitrine. Masterbot ne modifie pas tes publications.",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [
          [{ text: "✏️ Modifier le fichier", callback_data: "adm_files:edit:" + f.id }],
          [{ text: "🔄 Générer un nouveau code", callback_data: "adm_files:regen:" + f.id }],
          [{ text: "🗑️ Retirer de l'entrepôt", callback_data: "adm_files:askdelete:" + f.id }],
          [{ text: "⬅️ Retour aux fichiers", callback_data: "adm_files:list" }]
        ] }
      });
    } else await showStoredFiles(token, chatId);
  } else if (data.startsWith("adm_files:edit:")) {
    const id = data.slice("adm_files:edit:".length);
    const found = await query("SELECT title,product_code,access_level,price_stars FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
    if (found.rowCount) {
      const f = found.rows[0];
      const isPaid = f.access_level === "premium";
      await telegram(token, "sendMessage", {
        chat_id: chatId,
        text: "✏️ <b>Modifier le fichier</b>\n\n" + escapeHtml(f.title) +
          "\nCode : <code>" + escapeHtml(f.product_code) + "</code>\n" +
          "\n\n💳 <b>Tarification</b>\n" +
          (isPaid ? "🔒 Payant · ⭐ " + (f.price_stars || "Prix non défini") + " Stars" : "🟢 Gratuit") +
          "\n\nChoisis ce que tu veux modifier :",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [
          [{ text: "📝 Modifier le titre", callback_data: "adm_files:rename:" + id }],
          [{ text: "📄 Modifier la description", callback_data: "adm_files:describe:" + id }],
          [{ text: "⭐ Définir / modifier le prix", callback_data: "adm_files:price:" + id }],
          [{ text: isPaid ? "🟢 Rendre gratuit" : "🔒 Passer en payant", callback_data: "adm_files:toggle:" + id }],
          [{ text: "⬅️ Retour à la fiche", callback_data: "adm_files:item:" + id }]
        ] }
      });
    } else {
      await telegram(token, "sendMessage", { chat_id: chatId, text: "Fichier introuvable." });
    }
  } else if (data.startsWith("adm_files:newfree:")) {
    const id = data.slice("adm_files:newfree:".length);
    const changed = await query("UPDATE products SET access_level='free',price_stars=NULL,updated_at=NOW() WHERE id=$1::uuid AND status IN ('draft','published') RETURNING title,product_code", [id]);
    if (changed.rowCount) {
      const f = changed.rows[0];
      await telegram(token, "sendMessage", { chat_id: chatId,
        text: "🟢 <b>Fichier configuré comme gratuit !</b>\n\n📄 " + escapeHtml(f.title) +
          "\n🔐 Code : <code>" + escapeHtml(f.product_code) + "</code>\n\nTu peux copier ce code dans ta vitrine.",
        parse_mode: "HTML", reply_markup: { inline_keyboard: [
          [{ text: "📄 Modifier le fichier", callback_data: "adm_files:edit:" + id }],
          [{ text: "📦 Mes fichiers", callback_data: "adm_files:list" }]
        ] }
      });
    } else await showStoredFiles(token, chatId);
  } else if (data.startsWith("adm_files:toggle:")) {
    const id = data.slice("adm_files:toggle:".length);
    const found = await query("SELECT access_level,title FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
    if (found.rowCount) {
      const next = found.rows[0].access_level === "premium" ? "free" : "premium";
      await query("UPDATE products SET access_level=$2,price_stars=CASE WHEN $2='free' THEN NULL ELSE price_stars END,updated_at=NOW() WHERE id=$1::uuid", [id, next]);
      await telegram(token, "sendMessage", { chat_id: chatId, text:
        next === "premium"
          ? "🔒 <b>Produit passé en payant</b>\n\n" + escapeHtml(found.rows[0].title) + "\n\nLe fichier est maintenant verrouillé. Le client peut maintenant acheter ce fichier avec Telegram Stars si un prix a été défini. Utilise le bouton « Définir le prix en Stars » pour configurer son tarif."
          : "🟢 <b>Produit passé en gratuit</b>\n\n" + escapeHtml(found.rows[0].title) + "\n\nLa livraison par code est de nouveau autorisée.",
        parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "📄 Voir le produit", callback_data: "adm_files:item:" + id }]] } });
    } else {
      await telegram(token, "sendMessage", { chat_id: chatId, text: "Produit introuvable." });
    }
  } else if (data.startsWith("adm_files:rename:") || data.startsWith("adm_files:describe:")) {
    const action = data.startsWith("adm_files:rename:") ? "rename" : "describe";
    const id = data.slice(action === "rename" ? "adm_files:rename:".length : "adm_files:describe:".length);
    const found = await query("SELECT title,product_code,description FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
    if (found.rowCount) {
      const f = found.rows[0];
      await telegram(token, "sendMessage", { chat_id: chatId, text: action === "rename"
        ? "✏️ Pour modifier le titre, envoie :\n<code>/renommerfichier " + escapeHtml(f.product_code) + " Nouveau titre</code>"
        : "📝 Pour modifier la description, envoie :\n<code>/descriptionfichier " + escapeHtml(f.product_code) + " Ta description</code>",
        parse_mode: "HTML" });
    }
  } else if (data.startsWith("adm_files:regen:")) {
    const id = data.slice("adm_files:regen:".length);
    const found = await query("SELECT id FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
    if (found.rowCount) {
      const code = await makeUniqueCode();
      await query("UPDATE products SET product_code=$2 WHERE id=$1::uuid", [id, code]);
      await telegram(token, "sendMessage", { chat_id: chatId, text: "✅ Nouveau code généré : <code>" + code + "</code>\n\nPense à remplacer l'ancien code dans ta vitrine.", parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "📦 Mes fichiers", callback_data: "adm_files:list" }]] } });
    } else await showStoredFiles(token, chatId);
  } else if (data.startsWith("adm_files:askdelete:")) {
    const id = data.slice("adm_files:askdelete:".length);
    const found = await query("SELECT title FROM products WHERE id=$1::uuid AND status IN ('draft','published')", [id]);
    if (found.rowCount) {
      await telegram(token, "sendMessage", { chat_id: chatId, text: "⚠️ Confirmer le retrait de <b>" + escapeHtml(found.rows[0].title) + "</b> ? Le code ne permettra plus de récupérer ce fichier.", parse_mode: "HTML", reply_markup: { inline_keyboard: [
        [{ text: "Oui, retirer le fichier", callback_data: "adm_files:delete:" + id }],
        [{ text: "Annuler", callback_data: "adm_files:item:" + id }]
      ] } });
    }
  } else if (data.startsWith("adm_files:delete:")) {
    const id = data.slice("adm_files:delete:".length);
    const found = await query("SELECT telegram_chat_id,telegram_message_id FROM product_files WHERE product_id=$1::uuid ORDER BY created_at LIMIT 1", [id]);
    if (found.rowCount) {
      await query("UPDATE products SET status='archived' WHERE id=$1::uuid", [id]);
      try { await telegram(token, "deleteMessage", { chat_id: found.rows[0].telegram_chat_id, message_id: found.rows[0].telegram_message_id }); } catch (_) {}
      await telegram(token, "sendMessage", { chat_id: chatId, text: "✅ Fichier retiré de l'entrepôt. Son code est désormais désactivé.", reply_markup: { inline_keyboard: [[{ text: "📦 Mes fichiers", callback_data: "adm_files:list" }]] } });
    } else await showStoredFiles(token, chatId);
  }
  return true;
}

export async function deliverProductById(token, chatId, productId) {
  const result = await query(
    `SELECT p.id,p.title,p.access_level,p.price_amount,p.price_currency,p.content_text,p.product_code,
            pf.telegram_chat_id,pf.telegram_message_id,pf.file_name
     FROM products p LEFT JOIN LATERAL (
       SELECT telegram_chat_id,telegram_message_id,file_name FROM product_files
       WHERE product_id=p.id ORDER BY sort_order,created_at LIMIT 1
     ) pf ON TRUE
     WHERE p.id=$1 AND p.status IN ('draft','published')`,
    [productId]
  );
  if (!result.rowCount) throw new Error("Produit introuvable ou indisponible.");
  const p = result.rows[0];
  if (p.access_level !== "free") {
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text: "🔒 <b>" + escapeHtml(p.title) + "</b>\n\nCe contenu n'est pas disponible en téléchargement gratuit. Le système de paiement automatique n'est pas encore activé.",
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
  const unavailableMessage = "❌ <b>Fichier introuvable</b>\n\nLe code est peut-être incorrect, ou le fichier a été supprimé de l'entrepôt ou n'est plus disponible. Vérifie le code dans la description de la publication.\n\nSi le problème persiste, contacte-nous pour obtenir de l'aide.";
  const result = await query("SELECT id,access_level FROM products WHERE UPPER(product_code)=$1 AND status IN ('draft','published') LIMIT 1", [code]);
  if (!result.rowCount) {
    await sendContactOptions(token, message.chat.id, unavailableMessage);
    return true;
  }
  if (result.rows[0].access_level === "premium") {
    await sendStarsInvoice(token, message.chat.id, message.from.id, result.rows[0].id);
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
