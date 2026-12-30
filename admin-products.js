(() => {
  const form = document.querySelector("#productForm"), list = document.querySelector("#productList"),
    msg = document.querySelector("#productMessage"), dash = document.querySelector("#dashboard");
  let items = [], editing = null;
  const call = (url, options = {}) => api(url, options);
  const reset = () => { editing = null; form.reset(); form.querySelector("[type=submit]").textContent = "Add product"; };

  async function load() {
    try {
      const [cats, products] = await Promise.all([call("/api/categories"), call("/api/admin/products")]);
      items = products;
      form.categoryId.innerHTML = cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
      list.innerHTML = items.length ? `<table class="admin-table">${items.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.sku)}</td><td>${money(p.price_paise)}</td><td>${p.stock_quantity} in stock</td><td>${p.is_active ? "Visible" : "Hidden"}</td><td><button type="button" data-edit="${p.id}">Edit</button></td></tr>`).join("")}</table>` : "No products yet.";
    } catch (e) { msg.textContent = e.message; }
  }
  list.addEventListener("click", e => {
    const p = items.find(x => x.id === Number(e.target.dataset.edit));
    if (!p) return;
    editing = p.id;
    const values = { categoryId: p.category_id, name: p.name, sku: p.sku, description: p.description || "",
      priceRupees: p.price_paise / 100, stock: p.stock_quantity, wattage: p.wattage ?? "",
      warrantyYears: p.warranty_years ?? "", imageUrl: p.image_url || "" };
    for (const [k, v] of Object.entries(values)) form.elements[k].value = v;
    form.elements.isActive.checked = Boolean(p.is_active);
    form.querySelector("[type=submit]").textContent = "Save product";
    form.scrollIntoView();
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const d = await call(editing ? `/api/admin/products/${editing}` : "/api/admin/products",
        { method: editing ? "PUT" : "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      msg.textContent = d.message; reset(); await load();
    } catch (err) { msg.textContent = err.message; }
  });
  document.querySelector("#productCancel").addEventListener("click", reset);
  const visible = () => !dash.classList.contains("admin-hidden");
  new MutationObserver(() => visible() && load()).observe(dash, { attributeFilter: ["class"] });
  if (visible()) load();
})();
