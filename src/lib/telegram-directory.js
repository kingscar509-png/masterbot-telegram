import { query } from "./db";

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
const kb = rows => ({ inline_keyboard: rows });
const esc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const adminCheck = async id => (await query("SELECT 1 FROM admin_users WHERE telegram_user_id=$1 AND is_active=TRUE", [id])).rowCount > 0;
async function send(token, chatId, text, rows) {
  return telegram(token, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...(rows ? { reply_markup: kb(rows) } : {}) });
}
async function getPublicContacts() {
  const result = await query("SELECT value FROM bot_settings WHERE key='public_contacts' LIMIT 1");
  try { const parsed = JSON.parse(result.rows[0]?.value || "[]"); return Array.isArray(parsed) ? parsed.filter(c => c && c.url && c.label) : []; }
  catch (_) { return []; }
}
async function savePublicContacts(contacts) {
  await query("INSERT INTO bot_settings(key,value,updated_at) VALUES('public_contacts',$1,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()", [JSON.stringify(contacts)]);
}
export async function sendContactOptions(token, chatId, intro) {
  const contacts = await getPublicContacts();
  const rows = contacts.map(c => [{ text: (c.kind === "whatsapp" ? "🟢 " : "✈️ ") + c.label, url: c.url }]);
  rows.push([{ text: "✉️ Contacter le propriétaire sur Telegram", url: "tg://user?id=9031558904" }]);
  rows.push([{ text: "⬅️ Menu principal", callback_data: "home" }]);
  await send(token, chatId, intro || "👤 <b>Contacter l'équipe Masterbot</b>\\n\\nChoisis le moyen de contact qui te convient.", rows);
}
async function showAdminContacts(token, chatId) {
  const contacts = await getPublicContacts();
  const rows = contacts.map(c => [{ text: "🗑️ " + (c.kind === "whatsapp" ? "WhatsApp · " : "Telegram · ") + c.label, callback_data: "adm_dir:delete_contact:" + c.id }]);
  rows.push([{ text: "➕ Ajouter un contact", callback_data: "adm_dir:add_contact" }]);
  rows.push([{ text: "⬅️ Retour administration", callback_data: "adm_dir:back" }]);
  await send(token, chatId, contacts.length ? "📞 <b>Contacts visibles par les clients</b>\\n\\nAppuie sur un contact pour le supprimer." : "📞 <b>Aucun contact supplémentaire</b>\\n\\nAjoute un contact WhatsApp ou Telegram pour qu'il apparaisse aux clients.", rows);
}
async function saveDraft(userId, chatId, action, step, payload = {}) {
  await query(`INSERT INTO admin_directory_drafts(telegram_user_id,chat_id,action,step,payload,updated_at)
    VALUES($1,$2,$3,$4,$5::jsonb,NOW())
    ON CONFLICT(telegram_user_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,action=EXCLUDED.action,
    step=EXCLUDED.step,payload=EXCLUDED.payload,updated_at=NOW()`,
    [userId, chatId, action, step, JSON.stringify(payload)]);
}
async function adminMenu(token, chatId) {
  await send(token, chatId, "🛠️ <b>Administration du répertoire</b>\n\nAjoute et organise les vitrines Telegram et les sites utiles.", [
    [{ text: "➕ Ajouter un canal ou une vitrine", callback_data: "adm_dir:add_channel" }],
    [{ text: "🌐 Ajouter un site utile", callback_data: "adm_dir:add_site" }],
    [{ text: "📋 Voir les canaux", callback_data: "adm_dir:manage_channels" }, { text: "👥 Voir les groupes", callback_data: "adm_dir:manage_groups" }],
    [{ text: "🔗 Voir les sites", callback_data: "adm_dir:manage_sites" }],
    [{ text: "📞 Gérer les contacts clients", callback_data: "adm_dir:contacts" }],
    [{ text: "📦 Entrepôt de fichiers", callback_data: "adm_files:list" }],
    [{ text: "⚠️ Fichiers à vérifier", callback_data: "adm_dir:delivery_issues" }]
  ]);
}
async function startChannel(token, chatId, userId) {
  await saveDraft(userId, chatId, "channel", "role", {});
  await send(token, chatId, "Quel type de canal veux-tu ajouter ?", [
    [{ text: "🛍️ Vitrine (fichiers et publications)", callback_data: "adm_dir:role:vitrine" }],
    [{ text: "📢 Canal normal (films, actualités, etc.)", callback_data: "adm_dir:role:normal" }],
    [{ text: "✖️ Annuler", callback_data: "adm_dir:cancel" }]
  ]);
}
async function startSite(token, chatId, userId) {
  await saveDraft(userId, chatId, "site", "title", {});
  await send(token, chatId, "🌐 <b>Ajouter un site utile</b>\n\nEnvoie le nom du site.\n\nTu peux écrire /annuler à tout moment.");
}
function usernameFromInput(value) {
  const raw = String(value || "").trim();
  if (/^@[A-Za-z0-9_]{5,32}$/.test(raw)) return raw.slice(1);
  const match = raw.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_]{5,32})\/?(?:\?.*)?$/i);
  return match ? match[1] : null;
}
async function completeChannel(token, draft, raw) {
  const username = usernameFromInput(raw);
  if (!username) {
    await send(token, draft.chat_id, "Lien non reconnu. Envoie le nom public sous la forme <code>@nomducanal</code> ou <code>https://t.me/nomducanal</code>. Les liens privés d'invitation ne peuvent pas être vérifiés automatiquement.");
    return;
  }
  try {
    const chat = await telegram(token, "getChat", { chat_id: "@" + username });
    const expectedType = draft.payload.kind;
    if ((expectedType === "channel" && chat.type !== "channel") || (expectedType === "group" && !["group", "supergroup"].includes(chat.type))) {
      await send(token, draft.chat_id, "Ce lien ne correspond pas au type choisi. Recommence avec un " + (expectedType === "channel" ? "canal public." : "groupe public."));
      return;
    }
    const me = await telegram(token, "getMe", {});
    const member = await telegram(token, "getChatMember", { chat_id: chat.id, user_id: me.id });
    if (!["administrator", "creator"].includes(member.status)) {
      await send(token, draft.chat_id, "Je n'ai pas accès à cette vitrine. Ajoute d'abord le bot dans le canal ou groupe, puis renvoie son lien.");
      return;
    }
    await saveDraft(draft.telegram_user_id, draft.chat_id, "channel", "category", {
      kind: expectedType, channel_role: draft.payload.channel_role || "vitrine",
      chat_id: chat.id, username: chat.username || username,
      title: chat.title || username, public_url: "https://t.me/" + (chat.username || username)
    });
    await send(token, draft.chat_id, "✅ Vitrine reconnue : <b>" + esc(chat.title || username) + "</b>\n\nDans quelle catégorie faut-il la classer ? Envoie un thème court, par exemple : Films, Séries, Éducation, Agriculture, Communautés.");
  } catch (error) {
    await send(token, draft.chat_id, "❌ Je n'arrive pas à vérifier cette vitrine. Vérifie que le lien est public, que le bot a été ajouté au canal/groupe, puis réessaie.\n\nDétail : " + esc(String(error.message || "").slice(0, 180)));
  }
}
async function saveChannel(token, draft, category) {
  const p = draft.payload || {};
  await query(`INSERT INTO directory_channels(title,kind,category,chat_id,username,public_url,channel_role)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,
    kind=EXCLUDED.kind,category=EXCLUDED.category,username=EXCLUDED.username,
    public_url=EXCLUDED.public_url,channel_role=EXCLUDED.channel_role,is_active=TRUE`,
    [p.title, p.kind, category.slice(0, 60), p.chat_id, p.username, p.public_url, p.channel_role || "vitrine"]);
  await query("DELETE FROM admin_directory_drafts WHERE telegram_user_id=$1", [draft.telegram_user_id]);
  await send(token, draft.chat_id, "✅ <b>" + (p.channel_role === "normal" ? "Canal enregistré !" : "Vitrine enregistrée !") + "</b>\\n\\n" + esc(p.title) + "\\nCatégorie : " + esc(category) + "\\n\\n" + (p.channel_role === "normal" ? "Il apparaîtra dans « Canaux à découvrir »." : "Elle apparaîtra directement dans le menu principal."));
}
async function saveSite(token, draft) {
  const p = draft.payload || {};
  await query(`INSERT INTO directory_sites(title,url,description,category)
    VALUES($1,$2,$3,$4) ON CONFLICT(url) DO UPDATE SET title=EXCLUDED.title,
    description=EXCLUDED.description,category=EXCLUDED.category,is_active=TRUE`,
    [p.title, p.url, p.description || "", p.category || "Autres"]);
  await query("DELETE FROM admin_directory_drafts WHERE telegram_user_id=$1", [draft.telegram_user_id]);
  await send(token, draft.chat_id, "✅ <b>Site ajouté au répertoire !</b>\n\n" + esc(p.title) + "\n" + esc(p.url));
}
async function showChannels(token, chatId, kind, role = null) {
  const result = await query("SELECT title,category,public_url,kind FROM directory_channels WHERE is_active=TRUE AND kind=$1 AND ($2::text IS NULL OR channel_role=$2) ORDER BY category,title LIMIT 40", [kind, role]);
  const rows = result.rows.map(item => [{ text: (kind === "channel" ? "📢 " : "👥 ") + item.title + " · " + item.category, url: item.public_url }]);
  rows.push([{ text: "⬅️ Menu principal", callback_data: "home" }]);
  const heading = role === "normal" ? "📢 <b>Canaux à découvrir</b>" : kind === "channel" ? "🛍️ <b>Vitrines</b>" : "👥 <b>Groupes & communautés</b>";
  await send(token, chatId, result.rowCount ? heading + "\n\nChoisis un canal pour l'ouvrir :" : "Aucun canal n'est disponible dans cette rubrique pour le moment.", rows);
}
async function showAdminChannels(token, chatId) {
  const result = await query("SELECT id,title,category,channel_role FROM directory_channels WHERE is_active=TRUE AND kind='channel' ORDER BY channel_role,title LIMIT 40");
  const rows = result.rows.map(item => [{ text: "⚙️ " + (item.channel_role === "vitrine" ? "Vitrine · " : "Normal · ") + item.title, callback_data: "adm_dir:channel_options:" + item.id }]);
  rows.push([{ text: "➕ Ajouter un canal", callback_data: "adm_dir:add_channel" }]);
  rows.push([{ text: "⬅️ Retour administration", callback_data: "adm_dir:back" }]);
  await send(token, chatId, result.rowCount ? "🗂️ <b>Gestion des canaux</b>\n\nChoisis un canal pour le supprimer. Les canaux sont séparés entre vitrines et canaux normaux." : "Aucun canal enregistré pour le moment.", rows);
}
async function showSites(token, chatId) {
  const result = await query("SELECT title,description,category,url FROM directory_sites WHERE is_active=TRUE ORDER BY category,title LIMIT 40");
  const rows = result.rows.map(item => [{ text: "🌐 " + item.title + " · " + item.category, url: item.url }]);
  rows.push([{ text: "⬅️ Menu principal", callback_data: "home" }]);
  await send(token, chatId, result.rowCount ? "🌐 <b>Sites utiles</b>\n\nDes ressources sélectionnées pour apprendre, créer et développer tes projets :" : "Aucun site utile n'a encore été ajouté.", rows);
}

export async function searchDirectory(token, chatId, rawTerm) {
  const term = String(rawTerm || "").trim().replace(/\s+/g, " ");
  if (term.length < 2 || term.length > 60) {
    await send(token, chatId, term.length > 60 ? "Recherche trop longue. Limite : 60 caractères." : "🔎 <b>Recherche</b>\n\nEnvoie au moins deux caractères. Exemple : <code>/recherche films</code>.");
    return;
  }
  const pattern = "%" + term + "%";
  const result = await query(
    `SELECT * FROM (
      SELECT CASE WHEN kind='group' THEN 'Groupe' WHEN channel_role='normal' THEN 'Canal' ELSE 'Vitrine' END AS item_type,
             title,category,public_url AS url
      FROM directory_channels
      WHERE is_active=TRUE AND (title ILIKE $1 OR category ILIKE $1 OR COALESCE(description,'') ILIKE $1)
      UNION ALL
      SELECT 'Site'::text AS item_type,title,category,url
      FROM directory_sites
      WHERE is_active=TRUE AND (title ILIKE $1 OR category ILIKE $1 OR COALESCE(description,'') ILIKE $1)
    ) matches ORDER BY item_type,title LIMIT 12`,
    [pattern]
  );
  const rows = result.rows.map(item => [{ text: (item.item_type + " · " + item.title + " · " + item.category).slice(0, 64), url: item.url }]);
  rows.push([{ text: "⬅️ Menu principal", callback_data: "home" }]);
  await send(token, chatId, result.rowCount
    ? "🔎 <b>Résultats pour « " + esc(term) + " »</b>\n\n" + result.rowCount + " ressource(s) trouvée(s)."
    : "🔎 <b>Aucun résultat</b>\n\nAucune chaîne, communauté ou site ne correspond à « " + esc(term) + " ». Essaie un autre mot-clé.", rows);
}
async function showAdminDeliveryIssues(token, chatId) {
  const result = await query("SELECT id,product_code,error_message,occurrences FROM product_delivery_issues WHERE resolved_at IS NULL ORDER BY last_seen DESC LIMIT 20");
  const rows = result.rows.map(item => [{ text: ("⚠️ " + item.product_code + " · " + item.occurrences + " échec(s)").slice(0, 64), callback_data: "adm_dir:issue:" + item.id }]);
  rows.push([{ text: "⬅️ Retour administration", callback_data: "adm_dir:back" }]);
  await send(token, chatId, result.rowCount
    ? "⚠️ <b>Fichiers à vérifier</b>\n\nCes fichiers ont été trouvés, mais leur livraison a échoué. Ouvre un code pour voir le détail."
    : "✅ <b>Aucun fichier signalé</b>\n\nAucun échec de livraison n'a été enregistré.", rows);
}

export async function handleDirectoryAdminMessage(token, message) {
  if (!message?.from || message.chat?.type !== "private" || !(await adminCheck(message.from.id))) return false;
  const raw = String(message.text || "").trim();
  if (raw === "/admin") { await adminMenu(token, message.chat.id); return true; }
  const found = await query("SELECT * FROM admin_directory_drafts WHERE telegram_user_id=$1", [message.from.id]);
  if (!found.rowCount) return false;
  const draft = found.rows[0];
  if (raw.toLowerCase() === "/annuler") {
    await query("DELETE FROM admin_directory_drafts WHERE telegram_user_id=$1", [message.from.id]);
    await send(token, message.chat.id, "Opération annulée. Envoie /admin pour revenir au panneau.");
    return true;
  }
  if (!raw) return true;
  const p = draft.payload || {};
  if (draft.action === "channel") {
    if (draft.step === "link") await completeChannel(token, draft, raw);
    else if (draft.step === "category") await saveChannel(token, draft, raw);
    return true;
  }
  if (draft.action === "contact") {
    if (draft.step === "label") {
      if (raw.length < 2 || raw.length > 50) { await send(token, message.chat.id, "Le nom du contact doit contenir entre 2 et 50 caractères."); return true; }
      await saveDraft(message.from.id, message.chat.id, "contact", "value", { ...p, label: raw });
      await send(token, message.chat.id, p.kind === "whatsapp" ? "Envoie le numéro WhatsApp avec l'indicatif du pays. Exemple : +509 3XXX XXXX." : "Envoie le nom Telegram public (@nom) ou son lien https://t.me/nom.");
    } else if (draft.step === "value") {
      let url = ""; let display = raw;
      if (p.kind === "whatsapp") {
        const digits = raw.replace(/\D/g, "");
        if (digits.length < 8 || digits.length > 15) { await send(token, message.chat.id, "Numéro invalide. Envoie un numéro international avec indicatif, par exemple +509XXXXXXXX."); return true; }
        url = "https://wa.me/" + digits; display = "+" + digits;
      } else {
        const match = raw.match(/^@?([A-Za-z0-9_]{5,32})$/) || raw.match(/^https?:\/\/(?:www\.)?t\.me\/([A-Za-z0-9_]{5,32})\/?$/i);
        if (!match) { await send(token, message.chat.id, "Lien Telegram invalide. Envoie @nom ou https://t.me/nom."); return true; }
        url = "https://t.me/" + match[1]; display = "@" + match[1];
      }
      const contacts = await getPublicContacts();
      contacts.push({ id: String(Date.now()), kind: p.kind, label: p.label, display, url });
      await savePublicContacts(contacts);
      await query("DELETE FROM admin_directory_drafts WHERE telegram_user_id=$1", [message.from.id]);
      await send(token, message.chat.id, "✅ Contact ajouté. Il est maintenant visible dans la rubrique « Contacter le propriétaire » des clients.", [
        [{ text: "📞 Gérer les contacts", callback_data: "adm_dir:contacts" }],
        [{ text: "⬅️ Administration", callback_data: "adm_dir:back" }]
      ]);
    }
    return true;
  }
  if (draft.action === "site") {
    if (draft.step === "title") {
      if (raw.length < 2 || raw.length > 120) { await send(token, message.chat.id, "Le nom doit contenir entre 2 et 120 caractères."); return true; }
      await saveDraft(message.from.id, message.chat.id, "site", "url", { title: raw });
      await send(token, message.chat.id, "Envoie maintenant l'adresse complète du site, en commençant par https://");
    } else if (draft.step === "url") {
      try {
        const url = new URL(raw);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("URL invalide");
        await saveDraft(message.from.id, message.chat.id, "site", "category", { ...p, url: url.toString() });
        await send(token, message.chat.id, "Dans quelle catégorie classer ce site ? (ex. Éducation, IA, Agriculture, Productivité)");
      } catch (_) { await send(token, message.chat.id, "Adresse invalide. Envoie une URL complète, par exemple https://exemple.com"); }
    } else if (draft.step === "category") {
      await saveDraft(message.from.id, message.chat.id, "site", "description", { ...p, category: raw.slice(0, 60) });
      await send(token, message.chat.id, "Ajoute une courte description du site, ou envoie - pour ignorer.");
    } else if (draft.step === "description") {
      await saveSite(token, { ...draft, payload: { ...p, description: raw === "-" ? "" : raw.slice(0, 400) } });
    }
    return true;
  }
  return false;
}
export async function handleDirectoryAdminCallback(token, q) {
  const data = String(q.data || "");
  if (!data.startsWith("adm_dir") ) return false;
  if (!(await adminCheck(q.from.id))) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Accès réservé à l'administrateur.", show_alert: true });
    return true;
  }
  await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
  const chatId = q.message?.chat?.id;
  if (data === "adm_dir:add_channel") await startChannel(token, chatId, q.from.id);
  else if (data === "adm_dir:add_site") await startSite(token, chatId, q.from.id);
  else if (data === "adm_dir:manage_channels") await showAdminChannels(token, chatId);
  else if (data === "adm_dir:manage_groups") await showChannels(token, chatId, "group");
  else if (data === "adm_dir:manage_sites") await showSites(token, chatId);
  else if (data === "adm_dir:contacts") await showAdminContacts(token, chatId);
  else if (data === "adm_dir:delivery_issues") await showAdminDeliveryIssues(token, chatId);
  else if (data.startsWith("adm_dir:issue:")) {
    const id = data.slice("adm_dir:issue:".length);
    const found = await query("SELECT id,product_code,error_message,occurrences FROM product_delivery_issues WHERE id=$1::uuid AND resolved_at IS NULL", [id]);
    if (found.rowCount) {
      const issue = found.rows[0];
      await send(token, chatId, "⚠️ <b>Échec de livraison</b>\n\nCode : <code>" + esc(issue.product_code) + "</code>\nOccurrences : " + issue.occurrences + "\nDernière erreur : " + esc(issue.error_message || "Erreur Telegram"), [
        [{ text: "✅ Marquer comme traité", callback_data: "adm_dir:resolve_issue:" + issue.id }],
        [{ text: "⬅️ Liste des fichiers", callback_data: "adm_dir:delivery_issues" }]
      ]);
    } else await showAdminDeliveryIssues(token, chatId);
  } else if (data.startsWith("adm_dir:resolve_issue:")) {
    const id = data.slice("adm_dir:resolve_issue:".length);
    await query("UPDATE product_delivery_issues SET resolved_at=NOW() WHERE id=$1::uuid AND resolved_at IS NULL", [id]);
    await send(token, chatId, "✅ Signalement marqué comme traité.", [
      [{ text: "⚠️ Voir les autres signalements", callback_data: "adm_dir:delivery_issues" }],
      [{ text: "⬅️ Administration", callback_data: "adm_dir:back" }]
    ]);
  }
  else if (data === "adm_dir:back") await adminMenu(token, chatId);
  else if (data.startsWith("adm_dir:role:")) {
    const role = data.slice("adm_dir:role:".length);
    if (!["normal", "vitrine"].includes(role)) return true;
    await saveDraft(q.from.id, chatId, "channel", "kind", { channel_role: role });
    await send(token, chatId, "Le canal sera enregistré comme " + (role === "vitrine" ? "une vitrine." : "un canal normal.") + " Maintenant, choisis son type Telegram :", [
      [{ text: "📢 Canal public", callback_data: "adm_dir_kind:channel" }],
      [{ text: "👥 Groupe public", callback_data: "adm_dir_kind:group" }],
      [{ text: "✖️ Annuler", callback_data: "adm_dir:cancel" }]
    ]);
  } else if (data.startsWith("adm_dir:channel_options:")) {
    const id = data.slice("adm_dir:channel_options:".length);
    const found = await query("SELECT title,channel_role FROM directory_channels WHERE id=$1::uuid AND is_active=TRUE AND kind='channel'", [id]);
    if (found.rowCount) {
      const item = found.rows[0];
      await send(token, chatId, "⚙️ <b>" + esc(item.title) + "</b>\\n\\nType actuel : " + (item.channel_role === "vitrine" ? "Vitrine" : "Canal normal") + "\\nQue veux-tu faire ?", [
        [{ text: item.channel_role === "vitrine" ? "📢 Transformer en canal normal" : "🛍️ Transformer en vitrine", callback_data: "adm_dir:setrole:" + (item.channel_role === "vitrine" ? "n" : "v") + ":" + id }],
        [{ text: "🗑️ Supprimer ce canal", callback_data: "adm_dir:ask_delete_channel:" + id }],
        [{ text: "⬅️ Retour à la liste", callback_data: "adm_dir:manage_channels" }]
      ]);
    } else await showAdminChannels(token, chatId);
  } else if (data.startsWith("adm_dir:setrole:")) {
    const parts = data.split(":");
    const role = parts[2] === "n" ? "normal" : parts[2] === "v" ? "vitrine" : null;
    const id = parts[3];
    if (role && id) {
      await query("UPDATE directory_channels SET channel_role=$1 WHERE id=$2::uuid AND kind='channel'", [role, id]);
      await send(token, chatId, "✅ Type du canal mis à jour : " + (role === "vitrine" ? "Vitrine." : "Canal normal."), [
        [{ text: "🗂️ Retour à la gestion des canaux", callback_data: "adm_dir:manage_channels" }]
      ]);
    }
  } else if (data.startsWith("adm_dir:ask_delete_channel:")) {
    const id = data.slice("adm_dir:ask_delete_channel:".length);
    const found = await query("SELECT title FROM directory_channels WHERE id=$1::uuid AND is_active=TRUE", [id]);
    if (found.rowCount) await send(token, chatId, "⚠️ Confirmer la suppression de « " + esc(found.rows[0].title) + " » ?", [
      [{ text: "🗑️ Oui, supprimer", callback_data: "adm_dir:delete_channel:" + id }],
      [{ text: "↩️ Annuler", callback_data: "adm_dir:manage_channels" }]
    ]);
    else await showAdminChannels(token, chatId);
  } else if (data.startsWith("adm_dir:delete_channel:")) {
    const id = data.slice("adm_dir:delete_channel:".length);
    await query("UPDATE directory_channels SET is_active=FALSE WHERE id=$1::uuid AND kind='channel'", [id]);
    await send(token, chatId, "✅ Canal retiré du répertoire.", [
      [{ text: "🗂️ Gérer les canaux", callback_data: "adm_dir:manage_channels" }],
      [{ text: "⬅️ Administration", callback_data: "adm_dir:back" }]
    ]);
  } else if (data === "adm_dir:add_contact") {
    await saveDraft(q.from.id, chatId, "contact", "type", {});
    await send(token, chatId, "Quel type de contact veux-tu ajouter ?", [
      [{ text: "🟢 WhatsApp", callback_data: "adm_dir:type:whatsapp" }],
      [{ text: "✈️ Telegram", callback_data: "adm_dir:type:telegram" }],
      [{ text: "✖️ Annuler", callback_data: "adm_dir:cancel" }]
    ]);
  } else if (data.startsWith("adm_dir:type:")) {
    const kind = data.slice("adm_dir:type:".length);
    if (!["whatsapp", "telegram"].includes(kind)) return true;
    await saveDraft(q.from.id, chatId, "contact", "label", { kind });
    await send(token, chatId, "Donne un nom à ce contact. Exemple : Assistance WhatsApp, Service client, Support Telegram.");
  } else if (data.startsWith("adm_dir:delete_contact:")) {
    const id = data.slice("adm_dir:delete_contact:".length);
    const contacts = await getPublicContacts();
    const remaining = contacts.filter(c => String(c.id) !== id);
    if (remaining.length !== contacts.length) await savePublicContacts(remaining);
    await showAdminContacts(token, chatId);
  } else if (data === "adm_dir:cancel") {
    await query("DELETE FROM admin_directory_drafts WHERE telegram_user_id=$1", [q.from.id]);
    await send(token, chatId, "Opération annulée.");
  }
  return true;
}
export async function handleDirectoryAdminKindCallback(token, q) {
  const data = String(q.data || "");
  if (!data.startsWith("adm_dir_kind:")) return false;
  if (!(await adminCheck(q.from.id))) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: q.id, text: "Accès réservé à l'administrateur.", show_alert: true });
    return true;
  }
  const kind = data.slice("adm_dir_kind:".length);
  if (!["channel", "group"].includes(kind)) return false;
  await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
  const current = await query("SELECT payload FROM admin_directory_drafts WHERE telegram_user_id=$1 AND action='channel'", [q.from.id]);
  const previous = current.rows[0]?.payload || {};
  await saveDraft(q.from.id, q.message.chat.id, "channel", "link", { ...previous, kind });
  await send(token, q.message.chat.id, "Envoie le lien public ou le @nom de la vitrine.\n\n⚠️ Le bot doit déjà être ajouté au canal ou groupe. Les liens privés d'invitation ne sont pas vérifiables automatiquement. Pour l'instant, ajoute uniquement des vitrines publiques.");
  return true;
}
export async function handleDirectoryCallback(token, q) {
  const data = String(q.data || "");
  const chatId = q.message?.chat?.id;
  if (data === "dir:search") {
    await send(token, chatId, "🔎 <b>Rechercher dans Masterbot</b>\n\nEnvoie un mot-clé avec la commande :\n<code>/recherche films</code>\n<code>/recherche éducation</code>\n<code>/recherche agriculture</code>\n\nLa recherche couvre les chaînes, les groupes et les sites utiles.");
  }
  else if (data === "dir:channels") await showChannels(token, chatId, "channel", "normal");
  else if (data === "dir:groups") await showChannels(token, chatId, "group");
  else if (data === "dir:sites") await showSites(token, chatId);
  else if (data === "dir:files_help") {
    await send(token, chatId, "📥 <b>Comment récupérer un fichier avec son code ?</b>\n\n<b>Étape 1.</b> Ouvre la vitrine et repère la publication du fichier que tu souhaites obtenir.\n\n<b>Étape 2.</b> Lis la description de la publication et repère le <b>code de récupération</b> (exemple : <code>TEST0001</code>).\n\n<b>Étape 3.</b> Reviens dans cette conversation avec Masterbot.\n\n<b>Étape 4.</b> Envoie simplement le code au bot, comme un message normal. Ne l’envoie pas dans le canal vitrine.\n\n<b>Étape 5.</b> Si le code est valide et que le fichier est disponible, le bot te transmet directement le fichier ici. Si le code ne fonctionne pas, vérifie les caractères et réessaie.\n\n⚠️ <i>Les fichiers payants restent soumis à la validation de leur paiement. Le bot ne transmet pas un fichier payant tant que son accès n’est pas autorisé.</i>", [
      [{ text: "👤 Contacter le propriétaire de Masterbot", callback_data: "dir:contact" }],
      [{ text: "⬅️ Menu principal", callback_data: "home" }]
    ]);
  } else if (data === "dir:contact") {
    await sendContactOptions(token, chatId, "👤 <b>Contacter le propriétaire de Masterbot</b>\\n\\nTu as besoin d'aide avec un fichier ou tu souhaites discuter d'un service ? Choisis un moyen de contact ci-dessous.\\n\\nPour une demande de bot personnalisé, présente ton activité et les fonctions dont tu as besoin. Chaque projet est étudié individuellement.");
  } else if (data === "dir:help") {
    await send(token, chatId, "ℹ️ <b>Comment fonctionne Masterbot ?</b>\n\n📢 <b>Canaux vitrines</b> : ouvre directement les canaux publics affichés dans le menu principal. Ils présentent des contenus et des fichiers selon leurs thèmes.\n\n📥 <b>Obtenir un fichier</b> : consulte le guide étape par étape depuis le menu. Les conditions de commande ou de téléchargement sont indiquées par chaque vitrine.\n\n👥 <b>Groupes & communautés</b> : découvre des espaces pour échanger et rejoindre des communautés.\n\n🌐 <b>Sites utiles</b> : consulte une sélection de sites web pratiques pour apprendre, créer et développer tes projets.\n\n👤 <b>Contacter le propriétaire</b> : pour une demande personnalisée ou pour discuter de la création d'un bot Telegram destiné à ton activité.\n\n🏠 <b>Menu principal</b> : envoie /start à tout moment pour retrouver les vitrines et les rubriques.");
  }
}
