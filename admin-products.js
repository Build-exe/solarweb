const express = require("express");
const crypto = require("crypto");

module.exports = (auth, dbPool) => {
  const router = express.Router();
  router.use(auth);
  const text = (v, max) => String(v ?? "").trim().slice(0, max);
  const whole = v => (v === "" || v == null ? null : Number(v));
  const isWhole = v => v === null || (Number.isSafeInteger(v) && v >= 0 && v <= 1000000);

  function read(b = {}) {
    const p = {
      category_id: Number(b.categoryId), name: text(b.name, 160), sku: text(b.sku, 60),
      description: text(b.description, 3000), price_paise: Math.round(Number(b.priceRupees) * 100),
      stock_quantity: Number(b.stock), wattage: whole(b.wattage), warranty_years: whole(b.warrantyYears),
      image_url: text(b.imageUrl, 500) || null, is_active: b.isActive ? 1 : 0
    };
    const ok = p.name && p.sku && Number.isSafeInteger(p.category_id) && p.category_id > 0 &&
      Number.isSafeInteger(p.price_paise) && p.price_paise >= 100 &&
      p.stock_quantity !== null && isWhole(p.stock_quantity) && isWhole(p.wattage) && isWhole(p.warranty_years) &&
      (!p.image_url || p.image_url.startsWith("https://"));
    return ok ? p : null;
  }
  const fail = (e, res, next) => e.code === "ER_DUP_ENTRY"
    ? res.status(409).json({ error: "That SKU is already in use." }) : next(e);

  router.get("/", async (_req, res, next) => {
    try { const [rows] = await dbPool().query("SELECT * FROM products ORDER BY created_at DESC"); res.json(rows); }
    catch (e) { next(e); }
  });
  router.post("/", async (req, res, next) => {
    const p = read(req.body);
    if (!p) return res.status(400).json({ error: "Check the product fields. Image links must start with https://" });
    p.slug = `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 150)}-${crypto.randomBytes(3).toString("hex")}`;
    try { await dbPool().query("INSERT INTO products SET ?", [p]); res.status(201).json({ message: "Product added." }); }
    catch (e) { fail(e, res, next); }
  });
  router.put("/:id", async (req, res, next) => {
    const p = read(req.body), id = Number(req.params.id);
    if (!p || !Number.isSafeInteger(id)) return res.status(400).json({ error: "Check the product fields." });
    try {
      const [r] = await dbPool().query("UPDATE products SET ? WHERE id=?", [p, id]);
      if (!r.affectedRows) return res.status(404).json({ error: "Product not found." });
      res.json({ message: "Product saved." });
    } catch (e) { fail(e, res, next); }
  });
  return router;
};
