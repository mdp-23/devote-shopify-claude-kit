// A tiny shop with every fault scripts/qa/use-walk.mjs exists for, and the same shop with them fixed.
// shop(true) is the broken one. No real store, nothing leaves this computer.
import { createServer } from "node:http";

const SVG = '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="none" stroke="#111" stroke-width="3"/></svg>';
const PIC = `<svg width="180" height="100" viewBox="0 0 180 100"><rect width="180" height="100" fill="#246"/></svg>`;

// nudge: the page locks when the cart opens and lets its scrollbar's room go
const css = (bad, nudge) => `
html:has(.open){overflow:hidden} ${nudge ? "" : "html{scrollbar-gutter:stable}"}
*{box-sizing:border-box} body{margin:0;font:16px/1.4 Georgia,serif;background:#fff} main{display:block}
header{position:relative;display:flex;gap:16px;align-items:center;height:64px;padding:0 20px;background:#fff;z-index:5}
header ul{display:flex;gap:20px;list-style:none;margin:0;padding:0;flex:1} header a{color:#111;text-decoration:none;font-weight:700}
${bad ? "@media (max-width:989px){header nav a{font-weight:400}}" : ""}
header li{position:relative} header li ul{display:none;position:absolute;top:100%;left:0;flex-direction:column;gap:8px;padding:16px;width:180px;${bad ? "" : "background:#fff;border:1px solid #ccc;"}}
header li:hover ul{display:flex}
.icon{width:40px;height:40px;border:0;background:none;display:flex;align-items:center;justify-content:center}
.hero{height:420px;background:repeating-linear-gradient(45deg,#0a5078 0 12px,#c8dcf0 12px 24px)}
.row{position:relative;width:600px;margin:20px} .track{display:flex;gap:10px;overflow:hidden;width:600px} .track>*{flex:0 0 180px}
.row .next{position:absolute;right:0;top:-10px;width:40px;height:40px;z-index:${bad ? 0 : 3}} ${bad ? ".row .track{position:relative;z-index:1;margin-top:-20px;padding-top:40px}" : ""}
dialog .row .next{z-index:3} dialog{width:700px;height:500px;border:1px solid #111} .card{display:inline-block;width:160px;vertical-align:top} .box{height:150px;border:1px solid #999;padding:10px}
aside{position:fixed;right:0;top:0;bottom:0;width:420px;background:#fff;border-left:1px solid #111;z-index:9;padding:20px;display:none} .open aside{display:block} ${bad ? ".open main{margin-right:420px}" : ""}
.member{display:flex;gap:6px;align-items:flex-start;margin:20px 0} .member input{height:46px;width:200px} .member button{height:${bad ? 58 : 46}px;width:90px}
select{width:200px;height:44px;background:#111;color:#fff;border:1px solid #555;${bad ? "" : "appearance:none;-webkit-appearance:none;"}}
.foot a{display:flex;color:#111;text-decoration:none;width:200px} ${bad ? ".foot a:hover{text-decoration:underline}" : ".foot a:hover span{text-decoration:underline}"}
.film{position:relative;width:320px;height:180px;border:0;padding:0;background:#246;display:block;margin:20px} .film iframe{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;border:0}
details{position:relative;width:260px} details ul{position:absolute;z-index:4;background:#fff;border:1px solid #111;margin:0;padding:0;list-style:none;width:220px} details li{height:44px} .designs{${bad ? "overflow:hidden;" : ""}height:220px}
.pick{height:44px;white-space:nowrap;overflow:hidden;width:${bad ? "110px" : "auto"}}`;

const script = (bad) => `
const bad=${bad};
// Shopify's own icon and express buttons style themselves with a constructable stylesheet, missing before Safari 16.4
const styled=(root,text)=>{ try{ const s=new CSSStyleSheet(); s.replaceSync(text); root.adoptedStyleSheets=[s]; return true }catch(e){ if(bad) return false; const s=document.createElement('style'); s.textContent=text; root.append(s); return true } };
customElements.define('shopify-account',class extends HTMLElement{connectedCallback(){const r=this.attachShadow({mode:'open'});r.innerHTML='<i></i>';this.style.cssText='display:block;width:40px;height:40px';styled(r,'i{display:block;margin:10px;width:20px;height:20px;border:3px solid #111;box-sizing:border-box;border-radius:50%}')}});
customElements.define('shop-pay-wallet-button',class extends HTMLElement{connectedCallback(){const r=this.attachShadow({mode:'open'});r.innerHTML='<b>Pay</b>';this.style.cssText='display:block;height:48px;width:200px;overflow:hidden';if(!styled(r,'b{display:block;height:48px;background:linear-gradient(90deg,#5a31f4 60%,#fff 60%);color:#fff}'))r.innerHTML=''}});
customElements.define('shopify-accelerated-checkout-cart',class extends HTMLElement{connectedCallback(){this.style.display='block';this.attachShadow({mode:'open'}).innerHTML='<shop-pay-wallet-button></shop-pay-wallet-button>'}});
${bad ? "if(/Apple/.test(navigator.vendor)) setTimeout(()=>window.notInSafari(),50);" : ""}
const move=(b)=>b.closest('.row').querySelector('.track').scrollBy({left:190,behavior:'instant'});
addEventListener('DOMContentLoaded',()=>{
  document.querySelectorAll('main .row:not(.slow) .next').forEach(b=>b.onclick=()=>move(b));
  // a row that wakes up a moment after it comes into view: never, on the broken shop
  const slow=document.querySelector('.slow .next'); if(slow&&!bad) new IntersectionObserver((e)=>{if(e[0].isIntersecting)setTimeout(()=>slow.onclick=()=>move(slow),700)}).observe(slow);
  const d=document.querySelector('dialog'), q=d.querySelector('input'), out=d.querySelector('.out');
  let ready=false; const load=()=>import('/assets/row.js').then(()=>{ready=true;out.querySelectorAll('.next').forEach(b=>{b.hidden=false;b.onclick=()=>move(b)})});
  document.querySelector('.search').onclick=()=>{d.showModal();q.focus()};
  q.oninput=()=>setTimeout(()=>{ out.innerHTML='<div class="row"><button class="next" '+(bad?'':'type="button" hidden')+' aria-label="Next">&gt;</button><div class="track">'+'<div class="card">${PIC}Fins</div>'.repeat(6)+'</div></div>'+(bad?'<a class="card box" href="/pages/a">About</a><a class="card box" href="/pages/b">Contact</a>':'<a href="/pages/a">About</a> <a href="/pages/b">Contact</a>'); load(); if(ready) load(); },300);
  if(!bad) q.onfocus=load;
  document.querySelector('.cart').onclick=()=>document.body.classList.add('open');
  const f=document.querySelector('.film'); if(f){ const make=()=>{ if(!f.querySelector('iframe')){const i=document.createElement('iframe');i.src='/youtube-embed';f.append(i)} }; if(bad) f.onclick=make; else make(); }
  const s=document.querySelector('details a'); if(s&&!bad) s.onclick=(e)=>{e.preventDefault();document.querySelector('.grid').classList.toggle('sorted')};
});`;

const page = (bad, path, nudge) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Shop</title><style>${css(bad, nudge)}</style><script>${script(bad)}</script>
<body><header><nav style="flex:1"><ul><li><a href="/collections/all">Fins</a></li><li><a href="/pages/more">More</a><ul><li><a href="/pages/a">Floats</a></li><li><a href="/pages/b">Safety</a></li><li><a href="/pages/c">Artists</a></li></ul></li></ul></nav>
<button class="icon search" aria-label="Search">${SVG}</button><shopify-account></shopify-account><button class="icon cart" aria-label="Open cart">${SVG}</button></header>
<main><div class="hero"></div><p style="text-align:center">Made for the water</p>
${path === "/" ? `<div class="row"><button class="next" aria-label="Next">&gt;</button><div class="track">${`<div>${PIC}</div>`.repeat(6)}</div></div><div style="height:900px"></div><div class="row slow"><div class="head"><h2>Reviews</h2><a href="/pages/a">All reviews</a> <a href="/pages/b">Write one</a><button class="next" style="z-index:3" aria-label="Next review">&gt;</button></div><div class="track">${`<div>${PIC}</div>`.repeat(6)}</div></div><button class="film" aria-label="Play the film" type="button">${PIC}</button>` : ""}
${path.startsWith("/collections/") ? `<section class="designs"><details><summary>Sort: Price, low to high</summary><ul>${["price-ascending", "price-descending", "title-ascending", "title-descending", "created-ascending", "created-descending"].map((v) => `<li><a href="?sort_by=${v}">${v}</a></li>`).join("")}</ul></details><div class="grid">Fins</div></section><button class="pick" type="button">Sort: Price, low to high</button>` : ""}
${path === "/cart" ? member + PAY : ""}</main>
<aside><p>Cart</p>${member}<button type="button">Check out</button>${PAY}</aside>
<div class="foot"><select name="country"><option>Australia</option></select><a href="/pages/a"><span>About us</span></a></div>
<dialog><form action="/search"><input name="q" type="search"><div class="out"></div></form></dialog></body></html>`;
const member = '<div class="member"><input type="text" placeholder="Membership number"><button type="button">Apply</button></div>';
const PAY = "<shopify-accelerated-checkout-cart></shopify-accelerated-checkout-cart>";

export async function shop(bad, nudge = false) {
  const carts = new Map();
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    const send = (type, body, headers = {}) => { res.writeHead(200, { "content-type": type, "cache-control": "no-store", ...headers }); res.end(body); };
    const json = (o, h) => send("application/json", JSON.stringify(o), h);
    const id = /sid=(\w+)/.exec(req.headers.cookie || "")?.[1] || Math.random().toString(36).slice(2);
    if (pathname === "/products.json") return json({ products: [{ title: "Gift bundle", variants: [{ id: 1, available: true, price: "20" }] }, { title: "Fins", variants: [{ id: 2, available: true, price: "90" }] }] });
    if (pathname === "/cart/add.js") { carts.set(id, 1); return json({}, { "set-cookie": `sid=${id}; path=/` }); }
    if (pathname === "/cart/clear.js") { carts.delete(id); return json({}); }
    if (pathname === "/cart.js") return json({ item_count: carts.get(id) || 0 });
    if (pathname === "/assets/row.js") return send("text/javascript", "export {}");
    if (pathname === "/youtube-embed") return send("text/html", "<p>film</p>");
    if (pathname === "/favicon.ico") return send("image/x-icon", "");
    send("text/html; charset=utf-8", page(bad, pathname, nudge));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}
