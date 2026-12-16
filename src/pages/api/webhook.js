const CATEGORIES = [
  { id: "ia", name: "Intelligence artificielle", emoji: "🧠" },
  { id: "business", name: "Business et entrepreneuriat", emoji: "💼" },
  { id: "design", name: "Création et design", emoji: "🎨" },
  { id: "etudes", name: "Études et apprentissage", emoji: "📚" },
  { id: "marketing", name: "Réseaux sociaux et marketing", emoji: "📱" },
  { id: "tech", name: "Programmation et technologie", emoji: "💻" },
  { id: "productivite", name: "Productivité et vie quotidienne", emoji: "⚡" }
];

const PROMPTS = {
  ia: [
    { id: "ia1", title: "Expert polyvalent", text: "Agis comme un expert du sujet suivant : [SUJET].\nMon objectif : [OBJECTIF].\nMon niveau actuel : [DÉBUTANT / INTERMÉDIAIRE / AVANCÉ].\nDonne-moi une réponse précise, structurée et directement exploitable. Explique les notions difficiles simplement, signale les erreurs fréquentes et termine par les 3 actions les plus utiles pour avancer." },
    { id: "ia2", title: "Analyse approfondie", text: "Analyse [SUJET / PROBLÈME] avec rigueur. Sépare les faits vérifiables, les hypothèses et les recommandations. Identifie les enjeux, les risques, les opportunités et les angles morts. Donne des exemples concrets et une conclusion qui répond directement à ma question : [QUESTION]. N'invente aucune donnée ; indique clairement ce qui doit être vérifié." }
  ],
  business: [
    { id: "bu1", title: "Idée rentable", text: "Agis comme un consultant en création d'entreprise. Évalue cette idée : [IDÉE], dans le marché [PAYS / RÉGION], avec un budget de [BUDGET] et les ressources suivantes : [RESSOURCES]. Propose un modèle économique réaliste, les clients prioritaires, l'offre à vendre, les coûts, les sources de revenus, les risques et un plan de lancement concret. Privilégie les solutions accessibles avec mes moyens." },
    { id: "bu2", title: "Stratégie commerciale", text: "Construis une stratégie commerciale pour vendre [PRODUIT / SERVICE] à [CLIENTÈLE CIBLE]. Définis une proposition de valeur convaincante, une offre claire, un prix à tester, les canaux d'acquisition, un argumentaire de vente et 5 messages promotionnels. L'objectif est d'obtenir les premiers clients avec un budget de [BUDGET]." }
  ],
  design: [
    { id: "de1", title: "Identité de marque", text: "Agis comme un directeur artistique senior. Crée une identité de marque pour [NOM / ACTIVITÉ] destinée à [PUBLIC]. Le style recherché : [STYLE]. Définis le positionnement, la personnalité, une palette de couleurs avec codes HEX, les typographies, les règles du logo, le ton rédactionnel et 3 directions visuelles cohérentes. Le résultat doit être distinctif, professionnel et facile à appliquer." },
    { id: "de2", title: "Visuel publicitaire", text: "Conçois la direction créative d'un visuel publicitaire pour [PRODUIT / SERVICE]. Objectif : [OBJECTIF]. Public : [PUBLIC]. Format : [FORMAT]. Décris précisément la composition, le sujet principal, l'arrière-plan, la lumière, les couleurs, la hiérarchie du texte et l'appel à l'action. Fournis ensuite un prompt d'image complet, sans texte parasite ni éléments incohérents." }
  ],
  etudes: [
    { id: "et1", title: "Professeur personnel", text: "Agis comme un professeur patient et exigeant spécialisé en [MATIÈRE]. Je suis au niveau [NIVEAU] et je veux maîtriser [NOTION]. Explique progressivement avec des mots simples, un exemple concret, les erreurs à éviter et un résumé mémorisable. Termine par 5 questions de difficulté croissante et corrige mes réponses une par une." },
    { id: "et2", title: "Révision efficace", text: "Crée un programme de révision de [DURÉE] pour préparer [EXAMEN / OBJECTIF]. Matières ou chapitres : [LISTE]. Temps disponible par jour : [TEMPS]. Organise les séances, les exercices actifs, les rappels espacés et les mini-évaluations. Priorise les notions importantes et prévois une marge pour revoir mes points faibles." }
  ],
  marketing: [
    { id: "ma1", title: "Calendrier de contenu", text: "Agis comme un stratège social media. Crée un calendrier de contenu de 30 jours pour [MARQUE / THÈME], sur [PLATEFORME], destiné à [PUBLIC]. Pour chaque publication, indique le sujet, le format, l'accroche, l'idée principale et l'appel à l'action. Alterne contenu éducatif, divertissant, preuve de confiance et vente. Adapte les idées aux moyens de création disponibles : [MOYENS]." },
    { id: "ma2", title: "Publication virale", text: "Transforme le sujet [SUJET] en une publication captivante pour [PLATEFORME]. Public : [PUBLIC]. Objectif : [VUES / COMMENTAIRES / CLICS / VENTES]. Propose 5 accroches fortes, un texte naturel et rythmé, une conclusion qui incite à agir et des hashtags pertinents. Évite les promesses exagérées et les formulations artificielles." }
  ],
  tech: [
    { id: "te1", title: "Développeur senior", text: "Agis comme un développeur senior spécialisé en [TECHNOLOGIE]. Je veux créer [PROJET]. Environnement et contraintes : [DÉTAILS]. Fournis une solution complète, cohérente et maintenable. Donne le code prêt à intégrer, précise exactement les fichiers concernés, les dépendances nécessaires, les variables d'environnement à configurer et les tests à effectuer. Ne suppose pas qu'une étape a réussi sans preuve." },
    { id: "te2", title: "Débogage précis", text: "Aide-moi à corriger ce problème : [ERREUR / COMPORTEMENT]. Contexte technique : [STACK / ENVIRONNEMENT]. Code ou journaux : [COLLER ICI]. Identifie la cause la plus probable, distingue-la des autres hypothèses, puis donne le correctif exact. Préserve le fonctionnement existant, évite les changements inutiles et indique comment vérifier que le problème est résolu." }
  ],
  productivite: [
    { id: "pr1", title: "Organisation personnelle", text: "Agis comme un coach en organisation pragmatique. Voici mes objectifs : [OBJECTIFS]. Mes obligations : [OBLIGATIONS]. Mon temps disponible : [TEMPS]. Mes contraintes : [CONTRAINTES]. Construis un planning réaliste avec des priorités, des blocs de travail, des pauses et une marge pour les imprévus. Réduis les tâches inutiles et indique les 3 actions à faire en premier." },
    { id: "pr2", title: "Décision réfléchie", text: "Aide-moi à prendre une décision concernant [SITUATION]. Mes options : [OPTIONS]. Mes priorités : [PRIORITÉS]. Mes contraintes : [CONTRAINTES]. Compare les avantages, les inconvénients, les coûts, les risques et les conséquences à court et long terme. Signale les informations manquantes, puis recommande l'option la plus cohérente avec mes priorités en expliquant pourquoi." }
  ]
};

const HOME_TEXT = "Bienvenue dans <b>Masterbot</b> 🤖\n\nTon espace de prompts pratiques pour apprendre, créer, entreprendre et gagner du temps.\n\nChoisis une rubrique pour découvrir les prompts gratuits. La bibliothèque Premium est réservée aux membres ayant obtenu leur accès.";
const PREMIUM_TEXT = "🔒 <b>Bibliothèque Premium</b>\n\nCette rubrique est réservée aux membres Premium. Les modalités de paiement et d'activation seront communiquées avant l'ouverture.\n\nTu peux déjà explorer et utiliser gratuitement les prompts du catalogue.";

function keyboard(rows) { return { inline_keyboard: rows }; }
function homeKeyboard() {
  const rows = [];
  for (let i = 0; i < CATEGORIES.length; i += 2) {
    rows.push(CATEGORIES.slice(i, i + 2).map(c => ({ text: c.emoji + " " + c.name, callback_data: "cat:" + c.id })));
  }
  rows.push([{ text: "⭐ Bibliothèque Premium", callback_data: "premium" }]);
  rows.push([{ text: "ℹ️ Aide", callback_data: "help" }]);
  return keyboard(rows);
}
function categoryKeyboard(category) {
  const items = PROMPTS[category.id] || [];
  const rows = items.map(p => [{ text: "📄 " + p.title, callback_data: "p:" + p.id }]);
  rows.push([{ text: "⬅️ Toutes les rubriques", callback_data: "home" }]);
  return keyboard(rows);
}
function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
async function showHome(token, chatId, messageId) {
  const payload = { chat_id: chatId, text: HOME_TEXT, parse_mode: "HTML", reply_markup: homeKeyboard() };
  if (messageId) {
    try { await telegram(token, "editMessageText", { ...payload, message_id: messageId }); return; } catch (_) {}
  }
  await telegram(token, "sendMessage", payload);
}
async function showCategory(token, chatId, messageId, categoryId) {
  const category = CATEGORIES.find(c => c.id === categoryId);
  if (!category) return showHome(token, chatId, messageId);
  const text = category.emoji + " <b>" + escapeHtml(category.name) + "</b>\n\nChoisis un prompt gratuit :";
  await telegram(token, "editMessageText", {
    chat_id: chatId, message_id: messageId, text, parse_mode: "HTML",
    reply_markup: categoryKeyboard(category)
  });
}
async function showPrompt(token, chatId, messageId, promptId) {
  let prompt;
  let category;
  for (const c of CATEGORIES) {
    const found = (PROMPTS[c.id] || []).find(p => p.id === promptId);
    if (found) { prompt = found; category = c; break; }
  }
  if (!prompt) return showHome(token, chatId, messageId);
  const text = "📄 <b>" + escapeHtml(prompt.title) + "</b>\n<em>" + escapeHtml(category.name) + "</em>\n\n<pre>" + escapeHtml(prompt.text) + "</pre>\n\n💡 Appuie longuement sur le texte pour le copier, puis remplace les éléments entre crochets.";
  await telegram(token, "editMessageText", {
    chat_id: chatId, message_id: messageId, text, parse_mode: "HTML",
    reply_markup: keyboard([[{ text: "⬅️ Retour à la rubrique", callback_data: "cat:" + category.id }], [{ text: "🏠 Menu principal", callback_data: "home" }]])
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  const received = req.headers["x-telegram-bot-api-secret-token"];
  if (expected && received !== expected) return res.status(401).json({ ok: false });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(500).json({ ok: false, error: "Bot token not configured" });

  try {
    const update = req.body || {};
    if (update.callback_query) {
      const q = update.callback_query;
      await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
      const chatId = q.message?.chat?.id;
      const messageId = q.message?.message_id;
      if (chatId && messageId) {
        const data = q.data || "";
        if (data === "home") await showHome(token, chatId, messageId);
        else if (data === "premium") await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: PREMIUM_TEXT, parse_mode: "HTML", reply_markup: keyboard([[{ text: "⬅️ Retour au menu", callback_data: "home" }]]) });
        else if (data === "help") await telegram(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: "ℹ️ <b>Comment utiliser Masterbot ?</b>\n\n1. Choisis une rubrique.\n2. Sélectionne un prompt.\n3. Copie le texte et remplace les éléments entre crochets.\n\nCommandes : /start, /catalogue, /premium, /help.", parse_mode: "HTML", reply_markup: keyboard([[{ text: "⬅️ Retour au menu", callback_data: "home" }]]) });
        else if (data.startsWith("cat:")) await showCategory(token, chatId, messageId, data.slice(4));
        else if (data.startsWith("p:")) await showPrompt(token, chatId, messageId, data.slice(2));
      }
      return res.status(200).json({ ok: true });
    }

    const message = update.message;
    if (message?.chat?.id) {
      const raw = (message.text || "").trim();
      const command = raw.split(/\s+/)[0].split("@")[0].toLowerCase();
      if (command === "/start" || command === "/catalogue") await showHome(token, message.chat.id);
      else if (command === "/premium") await telegram(token, "sendMessage", { chat_id: message.chat.id, text: PREMIUM_TEXT, parse_mode: "HTML", reply_markup: keyboard([[{ text: "🏠 Ouvrir le catalogue gratuit", callback_data: "home" }]]) });
      else if (command === "/help") await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "ℹ️ <b>Commandes disponibles</b>\n/start — ouvrir le catalogue\n/catalogue — afficher les rubriques\n/premium — informations Premium\n/help — afficher cette aide", parse_mode: "HTML", reply_markup: keyboard([[{ text: "🏠 Ouvrir le catalogue", callback_data: "home" }]]) });
      else if (raw) await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "Je n'ai pas reconnu cette commande. Utilise /start pour ouvrir le catalogue. 😊" });
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Telegram webhook error:", error?.message || error);
    return res.status(200).json({ ok: true, handled: false });
  }
}
