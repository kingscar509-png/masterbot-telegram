import { query } from "../../lib/db";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const { category, subcategory, q, access, limit } = req.query;
  const conditions = ["p.status = 'published'"];
  const values = [];
  if (category) { values.push(String(category).slice(0,100)); conditions.push(`c.slug = $${values.length}`); }
  if (subcategory) { values.push(String(subcategory).slice(0,100)); conditions.push(`s.slug = $${values.length}`); }
  if (access === "free" || access === "premium") { values.push(access); conditions.push(`p.access_level = $${values.length}`); }
  if (q && String(q).trim()) {
    values.push("%" + String(q).trim().slice(0,100) + "%");
    conditions.push(`(p.title ILIKE $${values.length} OR p.description ILIKE $${values.length} OR p.content_text ILIKE $${values.length})`);
  }
  const parsedLimit = Number.parseInt(String(limit || "60"),10);
  values.push(Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit,1),100) : 60);
  try {
    const result = await query(
      `SELECT p.id,p.title,p.slug,p.description,p.preview,p.product_type,p.delivery_type,
              p.price_amount,p.price_currency,p.access_level,p.is_featured,p.published_at,
              CASE WHEN p.access_level='free' THEN p.content_text ELSE NULL END AS content_text,
              CASE WHEN p.access_level='free' THEN p.external_url ELSE NULL END AS external_url,
              c.name AS category_name,c.slug AS category_slug,
              s.name AS subcategory_name,s.slug AS subcategory_slug
       FROM products p
       LEFT JOIN categories c ON c.id=p.category_id
       LEFT JOIN subcategories s ON s.id=p.subcategory_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY p.is_featured DESC,p.sort_order ASC,p.published_at DESC NULLS LAST,p.created_at DESC
       LIMIT $${values.length}`, values
    );
    return res.status(200).json({ok:true,products:result.rows,count:result.rowCount});
  } catch(error) {
    console.error("Products API error:",error.message);
    return res.status(500).json({ok:false,error:"Unable to load products"});
  }
}
