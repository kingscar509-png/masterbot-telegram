import { useEffect, useMemo, useState } from "react";

const css = `
*{box-sizing:border-box}body{margin:0;background:#090e19;color:#eef3ff;font-family:Inter,system-ui,Arial,sans-serif}
button,input{font:inherit}.wrap{max-width:1100px;margin:auto;padding:28px 20px 70px}
.nav{display:flex;justify-content:space-between;align-items:center;gap:14px;margin-bottom:58px}
.logo{font-weight:850;letter-spacing:.3px;font-size:20px}.logo span{color:#69a9ff}
.pill{border:1px solid #2a3a55;color:#c7d6ef;border-radius:999px;padding:9px 14px;text-decoration:none;font-size:13px}
.hero{max-width:760px;margin-bottom:34px}.eyebrow{color:#70adff;font-size:12px;font-weight:800;letter-spacing:2px}
h1{font-size:clamp(36px,7vw,62px);line-height:1.04;letter-spacing:-2px;margin:14px 0}
.sub{color:#aab8ce;line-height:1.7;font-size:17px;max-width:660px}
.search{display:flex;gap:10px;margin:28px 0 18px;max-width:720px}
.search input{flex:1;min-width:0;background:#111b2d;border:1px solid #293b59;border-radius:13px;padding:15px 16px;color:white;outline:none}
.search input:focus{border-color:#68a7ff}.btn{border:0;border-radius:12px;background:#579fff;color:#071322;font-weight:800;padding:13px 18px;cursor:pointer}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 30px}
.chip{background:#111a2a;border:1px solid #293750;color:#c5d2e7;border-radius:999px;padding:9px 13px;cursor:pointer;font-size:13px}
.chip.active{background:#1d3d68;border-color:#579fff;color:#fff}
.section{display:flex;align-items:end;justify-content:space-between;gap:12px;margin:32px 0 15px}
.section h2{font-size:22px;margin:0}.muted{color:#8493ab;font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(235px,1fr));gap:13px}
.card{background:linear-gradient(145deg,#131e31,#101827);border:1px solid #26364f;border-radius:16px;padding:18px;min-height:190px;display:flex;flex-direction:column}
.cardtop{display:flex;justify-content:space-between;gap:10px;align-items:center}
.tag{font-size:11px;color:#a8caff;background:#1a2d49;padding:6px 9px;border-radius:99px}
.card h3{font-size:17px;margin:16px 0 8px}.desc{font-size:13px;color:#aab7cb;line-height:1.55}
.meta{margin-top:auto;padding-top:18px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.link{background:transparent;border:0;color:#80b7ff;font-weight:750;cursor:pointer;padding:7px 0}
.empty{padding:30px;border:1px dashed #34445f;border-radius:15px;color:#aab7cb;text-align:center}
.footer{margin-top:58px;border-top:1px solid #202d42;padding-top:22px;color:#71829c;font-size:12px}
.modalbg{position:fixed;inset:0;background:#02060dcc;display:grid;place-items:center;padding:18px;z-index:5}
.modal{background:#121d30;border:1px solid #344766;border-radius:18px;padding:22px;max-width:620px;width:100%;max-height:88vh;overflow:auto}
.modal pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#091322;border:1px solid #273a56;padding:14px;border-radius:12px;color:#dce9ff;font-size:13px}
@media(max-width:560px){.wrap{padding:20px 15px 50px}.nav{margin-bottom:42px}.search{flex-direction:column}.search .btn{width:100%}.section{align-items:start;flex-direction:column}}
`;

export default function Home() {
  const [categories,setCategories]=useState([]);
  const [products,setProducts]=useState([]);
  const [search,setSearch]=useState("");
  const [active,setActive]=useState("all");
  const [access,setAccess]=useState("all");
  const [selected,setSelected]=useState(null);
  const [botUrl,setBotUrl]=useState("");
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    let alive=true;
    Promise.all([fetch("/api/categories").then(r=>r.json()),fetch("/api/products?limit=100").then(r=>r.json()),fetch("/api/bot-info").then(r=>r.json()).catch(()=>({}))])
      .then(([c,p,b])=>{if(!alive)return;if(c.ok)setCategories(c.categories||[]);if(p.ok)setProducts(p.products||[]);if(b.username)setBotUrl("https://t.me/"+b.username);})
      .catch(()=>alive&&setError("Impossible de charger le catalogue pour le moment."))
      .finally(()=>alive&&setLoading(false));
    return()=>{alive=false};
  },[]);
  const shown=useMemo(()=>products.filter(p=>{
    const term=search.trim().toLowerCase();
    const matchesText=!term||[p.title,p.description,p.category_name,p.subcategory_name].some(x=>String(x||"").toLowerCase().includes(term));
    return matchesText&&(active==="all"||p.category_slug===active)&&(access==="all"||p.access_level===access);
  }),[products,search,active,access]);
  const copy=async text=>{try{await navigator.clipboard.writeText(text);alert("Copié dans le presse-papiers !")}catch(e){alert("Copie non disponible sur ce navigateur.")}};
  return <>
    <style>{css}</style>
    <main className="wrap">
      <nav className="nav"><div className="logo">MASTER<span>BOT</span> <span>✦</span></div><a className="pill" href={botUrl||"https://t.me/"} target="_blank" rel="noreferrer">Ouvrir Telegram ↗</a></nav>
      <section className="hero">
        <div className="eyebrow">BIBLIOTHÈQUE NUMÉRIQUE</div>
        <h1>Les bonnes ressources.<br/>Les meilleurs résultats.</h1>
        <p className="sub">Découvre des prompts prêts à utiliser, des documents et des ressources numériques pour apprendre, créer et développer tes projets.</p>
        <div className="search"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Rechercher un prompt, un sujet, une catégorie…"/><button className="btn" onClick={()=>{document.getElementById("catalogue")?.scrollIntoView({behavior:"smooth"})}}>Rechercher</button></div>
      </section>
      <div className="section"><h2>Explorer les catégories</h2><span className="muted">{categories.length} rubriques</span></div>
      <div className="filters">
        <button className={"chip "+(active==="all"?"active":"")} onClick={()=>setActive("all")}>Tout voir</button>
        {categories.map(c=><button key={c.id} className={"chip "+(active===c.slug?"active":"")} onClick={()=>setActive(c.slug)}>{c.emoji||"📁"} {c.name}</button>)}
      </div>
      <div className="section" id="catalogue"><h2>Le catalogue</h2><span className="muted">{shown.length} résultat(s)</span></div>
      <div className="filters">
        {[["all","Tous"],["free","Gratuits"],["premium","Premium"]].map(([v,l])=><button key={v} className={"chip "+(access===v?"active":"")} onClick={()=>setAccess(v)}>{l}</button>)}
      </div>
      {loading?<div className="empty">Chargement du catalogue…</div>:error?<div className="empty">{error}</div>:shown.length===0?<div className="empty">Aucun produit trouvé. Essaie un autre mot-clé ou une autre catégorie.</div>:
        <div className="grid">{shown.map(p=><article className="card" key={p.id}>
          <div className="cardtop"><span className="tag">{p.category_name||"Ressource"}</span><span className="muted">{p.access_level==="premium"?"⭐ Premium":"🆓 Gratuit"}</span></div>
          <h3>{p.title}</h3><div className="desc">{p.description||"Une ressource pratique à découvrir."}</div>
          <div className="meta"><span className="muted">{p.product_type==="prompt"?"Prompt":p.product_type}</span><button className="link" onClick={()=>setSelected(p)}>Découvrir →</button></div>
        </article>)}</div>}
      <section className="card" style={{marginTop:28,minHeight:0}}>
        <div className="cardtop"><strong>⭐ Bibliothèque Premium</strong><span className="tag">Bientôt disponible</span></div>
        <p className="desc">Des ressources avancées et des collections spécialisées. Les accès payants seront activés dans une prochaine phase.</p>
      </section>
      <footer className="footer">MASTERBOT · Catalogue de ressources numériques en français</footer>
    </main>
    {selected&&<div className="modalbg" onClick={()=>setSelected(null)}><section className="modal" onClick={e=>e.stopPropagation()}>
      <div className="cardtop"><span className="tag">{selected.category_name||"Ressource"}</span><button className="link" onClick={()=>setSelected(null)}>Fermer ✕</button></div>
      <h2>{selected.title}</h2><p className="desc">{selected.description}</p>
      {selected.access_level==="free"&&selected.content_text?<><div className="muted">Contenu à copier</div><pre>{selected.content_text}</pre><button className="btn" onClick={()=>copy(selected.content_text)}>Copier le contenu</button></>:<p className="desc">Cette ressource nécessite un accès Premium, qui sera activé ultérieurement.</p>}
      {selected.external_url&&<p><a className="link" href={selected.external_url} target="_blank" rel="noreferrer">Ouvrir la ressource ↗</a></p>}
    </section></div>}
  </>;
}
