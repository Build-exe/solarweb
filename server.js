require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT || 5000);
const production = process.env.NODE_ENV === "production";
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.warn("WARNING: Set a random JWT_SECRET of at least 32 characters in .env.");
}
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.FRONTEND_ORIGIN || "http://localhost:5000" }));
// Razorpay webhook signature uses the raw request body, so register it before express.json.
app.post("/api/payments/razorpay-webhook", express.raw({ type: "application/json" }), handleRazorpayWebhook);
app.use(express.json({ limit: "100kb" }));
app.use("/api/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 200 }));
app.use(express.static(path.join(__dirname, "public")));

let pool;
function dbPool() {
  if (!pool) pool = mysql.createPool({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
    waitForConnections: true, connectionLimit: 10, decimalNumbers: true
  });
  return pool;
}
const clean = (v, max=200) => typeof v === "string" ? v.trim().slice(0,max) : "";
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validPhone = v => /^[6-9]\d{9}$/.test(v);
const validPin = v => /^\d{6}$/.test(v);
const inr = paise => Number(paise) / 100;

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Admin sign-in required." });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin") return res.status(403).json({ error: "Admin access required." });
    req.admin = payload;
    next();
  } catch { return res.status(401).json({ error: "Session expired. Sign in again." }); }
}
function razorpayReady() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}
async function razorpayRequest(endpoint, body) {
  const authHeader = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1/${endpoint}`, {
    method: "POST",
    headers: { "Authorization": `Basic ${authHeader}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.description || "Payment provider request failed");
  return data;
}

app.get("/api/health", async (_req,res) => {
  try { await dbPool().query("SELECT 1"); res.json({ status:"ok", database:"connected", payments:razorpayReady()?"configured":"not_configured" }); }
  catch { res.status(503).json({ status:"degraded", database:"unavailable" }); }
});

app.get("/api/categories", async (_req,res,next) => {
  try { const [rows] = await dbPool().query("SELECT id,name,slug FROM categories ORDER BY name"); res.json(rows); }
  catch(e){next(e);}
});
app.get("/api/products", async (req,res,next) => {
  try {
    const search=clean(req.query.search,100), category=clean(req.query.category,80);
    const params=[]; let sql=`SELECT p.id,p.name,p.slug,p.description,p.sku,p.price_paise,p.stock_quantity,p.wattage,p.warranty_years,p.image_url,c.name category_name,c.slug category_slug
      FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1`;
    if(search){sql+=" AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)";params.push(`%${search}%`,`%${search}%`,`%${search}%`);}
    if(category){sql+=" AND c.slug=?";params.push(category);}
    sql+=" ORDER BY p.created_at DESC LIMIT 100";
    const [rows]=await dbPool().query(sql,params);res.json(rows);
  }catch(e){next(e);}
});
app.get("/api/products/:slug", async(req,res,next)=>{
  try{
    const [rows]=await dbPool().execute(`SELECT p.id,p.name,p.slug,p.description,p.sku,p.price_paise,p.stock_quantity,p.wattage,p.warranty_years,p.image_url,c.name category_name
      FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.slug=? AND p.is_active=1 LIMIT 1`,[clean(req.params.slug,180)]);
    if(!rows.length)return res.status(404).json({error:"Product not found"});res.json(rows[0]);
  }catch(e){next(e);}
});

app.post("/api/quotes", async(req,res,next)=>{
  try{
    const b=req.body||{};
    const name=clean(b.name,120), phone=clean(b.phone,10), email=clean(b.email,160);
    const property=clean(b.propertyType,20), system=clean(b.systemType,20)||"not_sure";
    const capacity=b.capacityKw===""||b.capacityKw==null?null:Number(b.capacityKw);
    const address=clean(b.address,500),city=clean(b.city,100),state=clean(b.state,100),pincode=clean(b.pincode,6);
    const bill=b.monthlyBillRupees===""||b.monthlyBillRupees==null?null:Number(b.monthlyBillRupees);
    const notes=clean(b.notes,1500);
    if(!name||!validPhone(phone)||!address||!city||!state||!validPin(pincode))return res.status(400).json({error:"Enter a name, valid 10-digit mobile number, address, city, state and 6-digit PIN code."});
    if(email&&!validEmail(email))return res.status(400).json({error:"Enter a valid email address."});
    if(!["residential","commercial","industrial"].includes(property))return res.status(400).json({error:"Choose a valid property type."});
    if(!["on_grid","off_grid","hybrid","not_sure"].includes(system))return res.status(400).json({error:"Choose a valid system type."});
    if(capacity!==null&&(!Number.isFinite(capacity)||capacity<0.5||capacity>10000))return res.status(400).json({error:"Capacity must be between 0.5 and 10,000 kW."});
    if(bill!==null&&(!Number.isFinite(bill)||bill<0||bill>100000000))return res.status(400).json({error:"Enter a valid monthly bill amount."});
    const [r]=await dbPool().execute(`INSERT INTO quote_requests(customer_name,phone,email,property_type,system_type,capacity_kw,address,city,state,pincode,monthly_bill_paise,notes)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,[name,phone,email||null,property,system,capacity,address,city,state,pincode,bill===null?null:Math.round(bill*100),notes||null]);
    res.status(201).json({message:"Quotation request received.",requestId:r.insertId});
  }catch(e){next(e);}
});

// Creates a pending order from server-priced products, then creates the Razorpay order.
// Shipping and GST are deliberately zero until the business confirms its pricing/tax rules.
app.post("/api/checkout/create", async(req,res,next)=>{
  const b=req.body||{};
  if(!razorpayReady())return res.status(503).json({error:"Online payments are not configured yet. Please use the quotation option."});
  const name=clean(b.name,120),phone=clean(b.phone,10),email=clean(b.email,160);
  const address=clean(b.address,500),city=clean(b.city,100),state=clean(b.state,100),pincode=clean(b.pincode,6);
  const items=Array.isArray(b.items)?b.items:[];
  if(!name||!validPhone(phone)||!address||!city||!state||!validPin(pincode))return res.status(400).json({error:"Complete all required customer and delivery fields."});
  if(email&&!validEmail(email))return res.status(400).json({error:"Enter a valid email address."});
  if(items.length<1||items.length>30)return res.status(400).json({error:"Cart must contain 1 to 30 product lines."});
  const quantities=new Map();
  for(const item of items){
    const id=Number(item.productId),qty=Number(item.quantity);
    if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(qty)||qty<1||qty>50)return res.status(400).json({error:"Invalid product or quantity in cart."});
    quantities.set(id,(quantities.get(id)||0)+qty);
  }
  const connection=await dbPool().getConnection();
  let orderId,orderNumber,total;
  try{
    await connection.beginTransaction();
    const ids=[...quantities.keys()];
    const [products]=await connection.query(`SELECT id,name,sku,price_paise,stock_quantity,is_active FROM products WHERE id IN (${ids.map(()=>"?").join(",")}) FOR UPDATE`,ids);
    if(products.length!==ids.length)throw Object.assign(new Error("One or more products are unavailable."),{status:400});
    let subtotal=0;
    const lineItems=[];
    for(const p of products){
      const qty=quantities.get(p.id);
      if(!p.is_active||p.stock_quantity<qty)throw Object.assign(new Error(`${p.name} is out of stock or has insufficient quantity.`),{status:409});
      subtotal+=Number(p.price_paise)*qty;
      if(!Number.isSafeInteger(subtotal))throw Object.assign(new Error("Cart total is too large."),{status:400});
      lineItems.push({id:p.id,name:p.name,sku:p.sku,price:Number(p.price_paise),qty});
    }
    const shipping=0,tax=0; // Must be configured with client/accountant before launch.
    total=subtotal+shipping+tax;
    if(total<100||!Number.isSafeInteger(total))throw Object.assign(new Error("Invalid order total."),{status:400});
    orderNumber=`SG-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const [order]=await connection.execute(`INSERT INTO orders(order_number,user_id,customer_name,customer_email,customer_phone,shipping_address,subtotal_paise,shipping_paise,tax_paise,total_paise,payment_status,order_status)
      VALUES(?,NULL,?,?,?,?,?,?,?,?, 'pending','pending')`,
      [orderNumber,name,email||null,phone,JSON.stringify({address,city,state,pincode}),subtotal,shipping,tax,total]);
    orderId=order.insertId;
    for(const item of lineItems){
      await connection.execute(`INSERT INTO order_items(order_id,product_id,product_name_snapshot,sku_snapshot,unit_price_paise,quantity,line_total_paise) VALUES(?,?,?,?,?,?,?)`,
        [orderId,item.id,item.name,item.sku,item.price,item.qty,item.price*item.qty]);
    }
    await connection.execute("INSERT INTO order_events(order_id,event_type,note,actor) VALUES(?,?,?,?)",[orderId,"created","Order created; awaiting payment","customer"]);
    await connection.commit();
  }catch(e){
    await connection.rollback();connection.release();
    return res.status(e.status||400).json({error:e.message||"Could not create order."});
  }
  connection.release();

  try{
    const rp=await razorpayRequest("orders",{amount:total,currency:"INR",receipt:orderNumber,notes:{store_order_id:String(orderId)}});
    await dbPool().execute("INSERT INTO payments(order_id,gateway,gateway_order_id,amount_paise,status) VALUES(?,?,?,?, 'created')",
      [orderId,"razorpay",rp.id,total]);
    res.status(201).json({orderId,orderNumber,amount:total,currency:"INR",razorpayOrderId:rp.id,keyId:process.env.RAZORPAY_KEY_ID});
  }catch(e){
    await dbPool().execute("UPDATE orders SET order_status='cancelled' WHERE id=? AND payment_status='pending'",[orderId]).catch(()=>{});
    next(e);
  }
});

app.post("/api/checkout/verify", async(req,res,next)=>{
  try{
    const orderId=Number(req.body.orderId);
    const razorpayOrderId=clean(req.body.razorpay_order_id,160);
    const paymentId=clean(req.body.razorpay_payment_id,160);
    const signature=clean(req.body.razorpay_signature,256);
    if(!Number.isSafeInteger(orderId)||!razorpayOrderId||!paymentId||!signature)return res.status(400).json({error:"Missing payment verification fields."});
    const expected=crypto.createHmac("sha256",process.env.RAZORPAY_KEY_SECRET||"").update(`${razorpayOrderId}|${paymentId}`).digest("hex");
    const a=Buffer.from(expected),b=Buffer.from(signature);
    if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(400).json({error:"Payment signature verification failed."});
    const conn=await dbPool().getConnection();
    try{
      await conn.beginTransaction();
      const [rows]=await conn.execute("SELECT p.id,p.order_id,p.amount_paise,o.payment_status FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.order_id=? AND p.gateway_order_id=? FOR UPDATE",[orderId,razorpayOrderId]);
      if(!rows.length)throw Object.assign(new Error("Payment order not found."),{status:404});
      const pay=rows[0];
      if(pay.payment_status==="paid"){await conn.commit();return res.json({message:"Payment already verified.",orderId});}
      await conn.execute("UPDATE payments SET gateway_payment_id=?,status='authorized' WHERE id=?",[paymentId,pay.id]);
      // Signature confirms checkout response authenticity. Final paid state is confirmed by the signed webhook.
      await conn.execute("INSERT INTO order_events(order_id,event_type,note,actor) VALUES(?,?,?,?)",[orderId,"payment_signature_verified","Checkout signature verified; awaiting gateway webhook capture","system"]);
      await conn.commit();
      res.json({message:"Payment response verified. Final confirmation will follow gateway confirmation.",orderId});
    }catch(e){await conn.rollback();throw e;}finally{conn.release();}
  }catch(e){next(e);}
});

async function handleRazorpayWebhook(req,res){
  try{
    const secret=process.env.RAZORPAY_WEBHOOK_SECRET;
    if(!secret)return res.status(503).send("Webhook not configured");
    const signature=req.headers["x-razorpay-signature"];
    const expected=crypto.createHmac("sha256",secret).update(req.body).digest("hex");
    if(typeof signature!=="string")return res.status(400).send("Missing signature");
    const a=Buffer.from(expected),b=Buffer.from(signature);
    if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(400).send("Invalid signature");
    const event=JSON.parse(req.body.toString("utf8"));
    if(event.event==="payment.captured"||event.event==="order.paid"){
      const payment=event.payload?.payment?.entity;
      const rpOrderId=payment?.order_id || event.payload?.order?.entity?.id;
      const paymentId=payment?.id;
      if(rpOrderId){
        const conn=await dbPool().getConnection();
        try{
          await conn.beginTransaction();
          const [rows]=await conn.execute("SELECT id,order_id FROM payments WHERE gateway_order_id=? FOR UPDATE",[rpOrderId]);
          if(rows.length){
            const p=rows[0];
            await conn.execute("UPDATE payments SET gateway_payment_id=COALESCE(?,gateway_payment_id),status='captured',webhook_event_id=? WHERE id=? AND (webhook_event_id IS NULL OR webhook_event_id=?)",
              [paymentId||null,event.id||null,p.id,event.id||null]);
            const [ord]=await conn.execute("SELECT payment_status FROM orders WHERE id=? FOR UPDATE",[p.order_id]);
            if(ord.length&&ord[0].payment_status!=="paid"){
              await conn.execute("UPDATE orders SET payment_status='paid',order_status='confirmed' WHERE id=?",[p.order_id]);
              await conn.execute("UPDATE products p JOIN order_items oi ON oi.product_id=p.id SET p.stock_quantity=p.stock_quantity-oi.quantity WHERE oi.order_id=? AND p.stock_quantity>=oi.quantity",[p.order_id]);
              await conn.execute("INSERT INTO order_events(order_id,event_type,note,actor) VALUES(?,?,?,?)",[p.order_id,"payment_captured","Payment captured and order confirmed","razorpay_webhook"]);
            }
          }
          await conn.commit();
        }catch(e){await conn.rollback();throw e;}finally{conn.release();}
      }
    }
    res.status(200).json({received:true});
  }catch(e){console.error("Webhook processing failed:",e.message);res.status(500).send("Webhook processing failed");}
}

// Admin sign-in is provisioned using environment variables. Use a long unique password.
app.post("/api/admin/login",rateLimit({windowMs:15*60*1000,limit:8}),async(req,res)=>{
  const email=clean(req.body?.email,160).toLowerCase();
  const password=typeof req.body?.password==="string"?req.body.password:"";
  const expectedEmail=(process.env.ADMIN_EMAIL||"").toLowerCase();
  const expectedPassword=process.env.ADMIN_PASSWORD||"";
  const ok=email===expectedEmail&&expectedEmail&&expectedPassword&&password.length>0&&
    crypto.timingSafeEqual(crypto.createHash("sha256").update(password).digest(),crypto.createHash("sha256").update(expectedPassword).digest());
  if(!ok)return res.status(401).json({error:"Invalid credentials."});
  if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)return res.status(503).json({error:"Admin authentication is not configured securely."});
  const token=jwt.sign({role:"admin",email},process.env.JWT_SECRET,{expiresIn:"4h",issuer:"solar-store"});
  res.json({token,expiresIn:14400});
});
app.get("/api/admin/summary",auth,async(_req,res,next)=>{
  try{
    const db=dbPool();
    const [[orders]]=await db.query("SELECT COUNT(*) total_orders, COALESCE(SUM(CASE WHEN payment_status='paid' THEN total_paise ELSE 0 END),0) revenue_paise FROM orders");
    const [[quotes]]=await db.query("SELECT COUNT(*) new_quotes FROM quote_requests WHERE status='new'");
    const [[stock]]=await db.query("SELECT COUNT(*) low_stock_products FROM products WHERE is_active=1 AND stock_quantity<=5");
    res.json({orders,revenueRupees:Number(orders.revenue_paise)/100,newQuotes:quotes.new_quotes,lowStockProducts:stock.low_stock_products});
  }catch(e){next(e);}
});
app.get("/api/admin/orders",auth,async(req,res,next)=>{
  try{
    const [rows]=await dbPool().query("SELECT id,order_number,customer_name,customer_phone,total_paise,payment_status,order_status,created_at FROM orders ORDER BY created_at DESC LIMIT 200");
    res.json(rows);
  }catch(e){next(e);}
});
app.patch("/api/admin/orders/:id/status",auth,async(req,res,next)=>{
  try{
    const id=Number(req.params.id),status=clean(req.body?.status,30);
    const allowed=["confirmed","packed","shipped","delivered","cancelled"];
    if(!Number.isSafeInteger(id)||id<1||!allowed.includes(status))return res.status(400).json({error:"Invalid order ID or status."});
    const [r]=await dbPool().execute("UPDATE orders SET order_status=? WHERE id=? AND payment_status='paid'",[status,id]);
    if(!r.affectedRows)return res.status(404).json({error:"Paid order not found."});
    await dbPool().execute("INSERT INTO order_events(order_id,event_type,note,actor) VALUES(?,?,?,?)",[id,"status_changed",`Order status changed to ${status}`,req.admin.email]);
    res.json({message:"Order status updated."});
  }catch(e){next(e);}
});
app.get("/api/admin/quotes",auth,async(_req,res,next)=>{
  try{const [rows]=await dbPool().query("SELECT * FROM quote_requests ORDER BY created_at DESC LIMIT 300");res.json(rows);}
  catch(e){next(e);}
});
app.patch("/api/admin/quotes/:id/status",auth,async(req,res,next)=>{
  try{
    const id=Number(req.params.id),status=clean(req.body?.status,30);
    const allowed=["new","contacted","survey_scheduled","quote_sent","approved","rejected","closed"];
    if(!Number.isSafeInteger(id)||id<1||!allowed.includes(status))return res.status(400).json({error:"Invalid request ID or status."});
    const [r]=await dbPool().execute("UPDATE quote_requests SET status=? WHERE id=?",[status,id]);
    if(!r.affectedRows)return res.status(404).json({error:"Quotation request not found."});
    res.json({message:"Quotation status updated."});
  }catch(e){next(e);}
});

app.use("/api/admin/products",require("./routes/admin-products")(auth,dbPool));

app.get("*",(req,res,next)=>{if(req.path.startsWith("/api/"))return next();res.sendFile(path.join(__dirname,"public","index.html"));});
app.use((req,res)=>res.status(404).json({error:"Not found"}));
app.use((err,_req,res,_next)=>{console.error("Request failed:",err.message);res.status(err.status||500).json({error:err.status?err.message:"Something went wrong. Please try again later."});});
app.listen(PORT,()=>console.log(`Solar Store running at http://localhost:${PORT}`));
