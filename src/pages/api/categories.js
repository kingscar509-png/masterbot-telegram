import { query } from "../../lib/db";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  try {
    const result = await query(
      `SELECT c.id, c.name, c.slug, c.description, c.emoji, c.sort_order,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', s.id, 'name', s.name, 'slug', s.slug,
                    'description', s.description, 'sort_order', s.sort_order
                  ) ORDER BY s.sort_order
                ) FILTER (WHERE s.id IS NOT NULL),
                '[]'::json
              ) AS subcategories
       FROM categories c
       LEFT JOIN subcategories s ON s.category_id = c.id AND s.is_active = TRUE
       WHERE c.is_active = TRUE
       GROUP BY c.id
       ORDER BY c.sort_order, c.name`
    );
    return res.status(200).json({ ok: true, categories: result.rows });
  } catch (error) {
    console.error("Categories API error:", error.message);
    return res.status(500).json({ ok: false, error: "Unable to load categories" });
  }
}
