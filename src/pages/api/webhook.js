import { query } from "../../lib/db";
import { deliverProductCode, handleAdminMessage, handleAdminCallback } from "../../lib/telegram-products";
import { handleStarsPreCheckout, handleStarsSuccessfulPayment, handleStarsAdminMessage, handleStarsAdminCallback } from "../../lib/telegram-stars";
import {
  handleDirectoryAdminMessage,
  handleDirectoryAdminCallback,
  handleDirectoryAdminKindCallback,
  handleDirectoryCallback,
  searchDirectory,
  sendContactOptions
} from "../../lib/telegram-directory";

function keyboard(rows) { return { inline_keyboard: rows }; }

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

async function sendHome(token, chatId) {
  const channels = await query(
    "SELECT title,category,public_url FROM directory_channels WHERE is_active=TRUE AND kind='channel' AND channel_role='vitrine' ORDER BY category,title LIMIT 35"
  );
  const rows = channels.rows.map(item => [{
    text: ("📢 " + item.title + " · " + item.category).slice(0, 64),
    url: item.public_url
  }]);

  rows.push([{ text: "📢 Canaux à découvrir", callback_data: "dir:channels" }]);
  rows.push([{ text: "👥 Groupes & communautés", callback_data: "dir:groups" }]);
  rows.push([{ text: "🌐 Sites utiles", callback_data: "dir:sites" }]);
  rows.push([{ text: "🔎 Rechercher une ressource", callback_data: "dir:search" }]);
  rows.push([{ text: "📥 Comment obtenir un fichier ?", callback_data: "dir:files_help" }]);
  rows.push([{ text: "👤 Contacter le propriétaire", callback_data: "dir:contact" }]);
  rows.push([{ text: "ℹ️ Comment fonctionne le bot ?", callback_data: "dir:help" }]);

  const intro = "Bienvenue sur <b>Masterbot</b> 👋\n\nIci, tu peux découvrir des canaux Telegram sélectionnés, rejoindre des communautés et trouver des sites utiles.\n\nChoisis une vitrine ou explore les canaux normaux et les autres rubriques ci-dessous.";
  const menuTitle = channels.rowCount
    ? "📚 <b>Vitrines disponibles</b>\nSélectionne un canal pour le découvrir :"
    : "📚 <b>Vitrines disponibles</b>\nAucun canal n'a encore été publié. Reviens bientôt !";

  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: intro + "\n\n" + menuTitle,
    parse_mode: "HTML",
    reply_markup: keyboard(rows)
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (expected && req.headers["x-telegram-bot-api-secret-token"] !== expected) {
    return res.status(401).json({ ok: false });
  }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(500).json({ ok: false, error: "Bot token not configured" });

  const update = req.body || {};
  try {

    if (update.pre_checkout_query) {
      await handleStarsPreCheckout(token, update.pre_checkout_query);
      return res.status(200).json({ ok: true });
    }
    if (update.message?.successful_payment) {
      await handleStarsSuccessfulPayment(token, update.message);
      return res.status(200).json({ ok: true });
    }

    if (update.callback_query) {
      const q = update.callback_query;
      if (await handleStarsAdminCallback(token, q)) return res.status(200).json({ ok: true });
      if (await handleAdminCallback(token, q)) return res.status(200).json({ ok: true });
      if (await handleDirectoryAdminKindCallback(token, q)) return res.status(200).json({ ok: true });
      if (await handleDirectoryAdminCallback(token, q)) return res.status(200).json({ ok: true });

      await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
      if (q.data === "home") {
        await sendHome(token, q.message.chat.id);
      } else if (["dir:channels", "dir:groups", "dir:sites", "dir:search", "dir:help", "dir:files_help", "dir:contact"].includes(q.data)) {
        await handleDirectoryCallback(token, q);
      }
      return res.status(200).json({ ok: true });
    }

    const message = update.message;
    if (message?.chat?.id && message.from) {
      if (await handleStarsAdminMessage(token, message)) return res.status(200).json({ ok: true });
      // Route admin files to the warehouse handler before directory drafts can consume media updates.
      if (await handleAdminMessage(token, message)) return res.status(200).json({ ok: true });
      if (await handleDirectoryAdminMessage(token, message)) return res.status(200).json({ ok: true });

      const raw = String(message.text || "").trim();
      const command = raw.split(" ")[0].split("@")[0].toLowerCase();

      if (command === "/paysupport") {
        await sendContactOptions(token, message.chat.id, "⭐ Assistance paiement\n\nSi tu as payé sans recevoir ton fichier, conserve ton reçu Telegram et contacte-nous pour obtenir de l’aide.");
      } else if (command === "/start" || command === "/menu") {
        await sendHome(token, message.chat.id);
      } else if (command === "/recherche" || command === "/search") {
        await searchDirectory(token, message.chat.id, raw.split(/\s+/).slice(1).join(" "));
      } else if (command === "/admin") {
        await telegram(token, "sendMessage", {
          chat_id: message.chat.id,
          text: "Accès administrateur uniquement. Envoie /admin en conversation privée avec le bot."
        });
      } else if (/^[A-Za-z0-9_-]{3,40}$/.test(raw)) {
        const delivered = await deliverProductCode(token, message, raw);
        if (!delivered) {
          await telegram(token, "sendMessage", {
            chat_id: message.chat.id,
            text: "❌ Code introuvable ou invalide. Vérifie qu'il est correctement recopié depuis la description du fichier, puis renvoie-le ici.\n\nEnvoie /start pour retrouver le menu et le guide."
          });
        }
      } else if (command === "/help" || command === "/aide") {
        await telegram(token, "sendMessage", {
          chat_id: message.chat.id,
          text: "ℹ️ <b>Centre d'aide Masterbot</b>\n\n📢 <b>Découvrir</b>\n• Canaux vitrines et canaux à découvrir\n• Groupes et communautés Telegram\n• Sites et ressources utiles\n• Recherche par mot-clé\n\n📥 <b>Obtenir un fichier</b>\n1. Trouve le code dans la publication de la vitrine.\n2. Envoie simplement ce code au bot.\n3. Un fichier gratuit est envoyé directement. Pour un fichier payant, suis les instructions de paiement Telegram Stars.\n\n👤 <b>Besoin d'aide ?</b>\nUtilise « Contacter le propriétaire » dans le menu principal.\n\nEnvoie /start pour afficher le menu avec tous les boutons.",
          parse_mode: "HTML",
          reply_markup: keyboard([
            [{ text: "🏠 Menu principal", callback_data: "home" }],
            [{ text: "🔎 Rechercher une ressource", callback_data: "dir:search" }],
            [{ text: "📥 Guide des fichiers", callback_data: "dir:files_help" }],
            [{ text: "👤 Contacter le propriétaire", callback_data: "dir:contact" }]
          ])
        });
      } else if (raw) {
        await telegram(token, "sendMessage", {
          chat_id: message.chat.id,
          text: "Pour découvrir les vitrines et les ressources, envoie /start. 😊"
        });
      }
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Telegram directory webhook error:", error?.message || error);
    if (update.pre_checkout_query || update.message?.successful_payment) {
      return res.status(500).json({ ok: false, retry: true });
    }
    return res.status(200).json({ ok: true, handled: false });
  }
}
