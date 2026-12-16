import { query } from "../../lib/db";
import { createAdminToken, isAdminRequest, passwordMatches } from "../../lib/admin-auth";

function slugify(value) {
  return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,90);
}
function clean(value,max=5000){return String(value??"").trim().slice(0,max)}
function fail(res,status,message){return res.status(status).json({ok:false,error:message})}

export default async function handler(req,res) {
  if(req.method==="POST" && req.body?.action==="login") {
    if(!passwordMatches(req.body.password)) return fail(res,401,"Mot de passe incorrect");
    const token=createAdminToken();
    res.setHeader("Set-Cookie","mb_admin="+token+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800");
    return res.status(200).json({ok:true});
  }
  if(req.method==="POST" && req.body?.action==="logout") {
    res.setHeader("Set-Cookie","mb_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    return res.status(200).json({ok:true});
  }
  if(!isAdminRequest(req)) return fail(res,401,"Authentification requise");
  try {
    if(req.method==="GET") {
      const [stats,products,categories,customers,requests,announcements]=await Promise.all([
        query(`SELECT (SELECT COUNT(*) FROM products)::int AS products,
          (SELECT COUNT(*) FROM products WHERE status='published')::int AS published,
          (SELECT COUNT(*) FROM customers)::int AS customers,
          (SELECT COUNT(*) FROM customer_requests WHERE status IN ('new','in_progress'))::int AS open_requests`),
        query(`SELECT p.id,p.title,p.slug,p.description,p.product_type,p.access_level,p.delivery_type,p.price_amount,p.price_currency,p.status,p.category_id,p.subcategory_id,p.content_text,p.external_url,p.is_featured,c.name AS category_name,s.name AS subcategory_name
          FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN subcategories s ON s.id=p.subcategory_id
          ORDER BY p.created_at DESC LIMIT 200`),
        query(`SELECT c.id,c.name,c.slug,c.emoji,c.description,c.is_active,
          COALESCE(json_agg(json_build_object('id',s.id,'name',s.name,'slug',s.slug,'is_active',s.is_active) ORDER BY s.sort_order) FILTER(WHERE s.id IS NOT NULL),'[]'::json) AS subcategories
          FROM categories c LEFT JOIN subcategories s ON s.category_id=c.id
          GROUP BY c.id ORDER BY c.sort_order,c.name`),
        query("SELECT id,telegram_user_id,username,first_name,last_name,last_seen_at,is_blocked FROM customers ORDER BY last_seen_at DESC LIMIT 200"),
        query(`SELECT r.id,r.subject,r.message,r.status,r.created_at,c.telegram_user_id,c.chat_id,c.username,c.first_name,c.last_name
          FROM customer_requests r JOIN customers c ON c.id=r.customer_id ORDER BY r.created_at DESC LIMIT 200`),
        query("SELECT id,title,message,status,created_at,sent_at FROM announcements ORDER BY created_at DESC LIMIT 50")
      ]);
      return res.status(200).json({ok:true,stats:stats.rows[0],products:products.rows,categories:categories.rows,customers:customers.rows,requests:requests.rows,announcements:announcements.rows});
    }
    if(req.method==="POST") {
      const b=req.body||{};
      if(b.action==="create_product") {
        const title=clean(b.title,180),slug=slugify(b.slug||title);
        if(!title||!slug) return fail(res,400,"Titre obligatoire");
        const allowedTypes=["prompt","pdf","document","telegram_channel","course","template","software","service","other"];
        const allowedDelivery=["text","file","link","manual","mixed"];
        const type=allowedTypes.includes(b.product_type)?b.product_type:"other";
        const delivery=allowedDelivery.includes(b.delivery_type)?b.delivery_type:"text";
        const access=b.access_level==="premium"?"premium":"free";
        const price=b.price_amount===""||b.price_amount==null?null:Number(b.price_amount);
        if(price!==null&&(!Number.isFinite(price)||price<0)) return fail(res,400,"Prix invalide");
        const result=await query(`INSERT INTO products(category_id,subcategory_id,title,slug,description,product_type,content_text,external_url,price_amount,price_currency,access_level,delivery_type,status,is_featured,published_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,CASE WHEN $13='published' THEN NOW() ELSE NULL END)
          RETURNING id,title,slug,status`,[
          b.category_id||null,b.subcategory_id||null,title,slug,clean(b.description,3000),type,
          clean(b.content_text,20000)||null,clean(b.external_url,2000)||null,price,
          clean(b.price_currency,8)||"USD",access,delivery,b.status==="published"?"published":"draft",Boolean(b.is_featured)
        ]);
        return res.status(201).json({ok:true,product:result.rows[0]});
      }
      if(b.action==="create_category") {
        const name=clean(b.name,100),slug=slugify(b.slug||name);
        if(!name||!slug) return fail(res,400,"Nom obligatoire");
        const r=await query("INSERT INTO categories(name,slug,description,emoji,sort_order) VALUES($1,$2,$3,$4,$5) RETURNING *",[name,slug,clean(b.description,500)||null,clean(b.emoji,8)||"📁",Number(b.sort_order)||0]);
        return res.status(201).json({ok:true,category:r.rows[0]});
      }
      if(b.action==="create_subcategory") {
        const name=clean(b.name,100),slug=slugify(b.slug||name);
        if(!name||!slug||!b.category_id) return fail(res,400,"Catégorie et nom obligatoires");
        const r=await query("INSERT INTO subcategories(category_id,name,slug,description,sort_order) VALUES($1,$2,$3,$4,$5) RETURNING *",[b.category_id,name,slug,clean(b.description,500)||null,Number(b.sort_order)||0]);
        return res.status(201).json({ok:true,subcategory:r.rows[0]});
      }
      if(b.action==="reply_request") {
        const request=await query(`SELECT r.id,r.status,c.chat_id FROM customer_requests r JOIN customers c ON c.id=r.customer_id WHERE r.id=$1`,[b.request_id]);
        if(!request.rowCount) return fail(res,404,"Demande introuvable");
        const message=clean(b.message,3500);
        if(!message) return fail(res,400,"Réponse vide");
        const adminId=Number(b.admin_telegram_user_id)||null;
        await query("INSERT INTO admin_replies(request_id,admin_telegram_user_id,message) VALUES($1,$2,$3)",[b.request_id,adminId,message]);
        let sent=false;
        if(request.rows[0].chat_id&&process.env.TELEGRAM_BOT_TOKEN) {
          const tg=await fetch("https://api.telegram.org/bot"+process.env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:request.rows[0].chat_id,text:"💬 Réponse à ta demande Masterbot :\n\n"+message})});
          const data=await tg.json();sent=Boolean(data.ok);
        }
        await query("UPDATE customer_requests SET status='in_progress',updated_at=NOW() WHERE id=$1",[b.request_id]);
        await query("UPDATE admin_replies SET sent_to_telegram_at=CASE WHEN $2 THEN NOW() ELSE NULL END WHERE request_id=$1 AND id=(SELECT id FROM admin_replies WHERE request_id=$1 ORDER BY created_at DESC LIMIT 1)",[b.request_id,sent]);
        return res.status(200).json({ok:true,sent});
      }
      if(b.action==="create_announcement") {
        const title=clean(b.title,180),message=clean(b.message,3500);
        if(!title||!message) return fail(res,400,"Titre et message obligatoires");
        const r=await query("INSERT INTO announcements(title,message,status) VALUES($1,$2,'draft') RETURNING *",[title,message]);
        return res.status(201).json({ok:true,announcement:r.rows[0]});
      }
      return fail(res,400,"Action inconnue");
    }
    if(req.method==="PATCH") {
      const b=req.body||{};
      if(b.action==="update_product") {
        const allowed=["draft","published","archived"];
        const status=allowed.includes(b.status)?b.status:"draft";
        const r=await query(`UPDATE products SET title=$2,description=$3,content_text=$4,external_url=$5,access_level=$6,status=$7,
          published_at=CASE WHEN $7='published' THEN COALESCE(published_at,NOW()) ELSE published_at END,
          updated_at=NOW() WHERE id=$1 RETURNING id,title,status`,
          [b.id,clean(b.title,180),clean(b.description,3000),clean(b.content_text,20000)||null,clean(b.external_url,2000)||null,b.access_level==="premium"?"premium":"free",status]);
        return res.status(200).json({ok:true,product:r.rows[0]});
      }
      if(b.action==="update_request") {
        const status=["new","in_progress","handled","closed"].includes(b.status)?b.status:"new";
        const r=await query("UPDATE customer_requests SET status=$2,updated_at=NOW() WHERE id=$1 RETURNING id,status",[b.id,status]);
        return res.status(200).json({ok:true,request:r.rows[0]});
      }
      if(b.action==="toggle_category") {
        const r=await query("UPDATE categories SET is_active=$2,updated_at=NOW() WHERE id=$1 RETURNING id,is_active",[b.id,Boolean(b.is_active)]);
        return res.status(200).json({ok:true,category:r.rows[0]});
      }
      if(b.action==="toggle_customer") {
        const r=await query("UPDATE customers SET is_blocked=$2 WHERE id=$1 RETURNING id,is_blocked",[b.id,Boolean(b.is_blocked)]);
        return res.status(200).json({ok:true,customer:r.rows[0]});
      }
      return fail(res,400,"Action inconnue");
    }
    return res.status(405).json({ok:false,error:"Method not allowed"});
  } catch(error) {
    console.error("Admin API error:",error.message);
    return fail(res,500,"Erreur pendant l'opération. Vérifie les champs et réessaie.");
  }
}
