export default function Home() {
  const categories = [
    ["🧠", "Intelligence artificielle"],
    ["💼", "Business et entrepreneuriat"],
    ["🎨", "Création et design"],
    ["📚", "Études et apprentissage"],
    ["📱", "Réseaux sociaux et marketing"],
    ["💻", "Programmation et technologie"],
    ["⚡", "Productivité et vie quotidienne"]
  ];
  return (
    <main style={{ minHeight: "100vh", background: "#0b1020", color: "#f5f7fb", fontFamily: "Arial, sans-serif", padding: "48px 20px" }}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>
        <div style={{ color: "#79aaff", fontWeight: 700, letterSpacing: 2, fontSize: 13 }}>MASTERBOT · PROMPT LIBRARY</div>
        <h1 style={{ fontSize: 42, margin: "14px 0 10px" }}>Les bons prompts.<br />De meilleurs résultats.</h1>
        <p style={{ color: "#b8c2d6", fontSize: 17, lineHeight: 1.7 }}>Un catalogue pratique pour exploiter l’intelligence artificielle, développer tes projets, apprendre et créer plus efficacement.</p>
        <a href="https://t.me/" style={{ display: "inline-block", marginTop: 18, padding: "13px 20px", borderRadius: 10, background: "#579fff", color: "#08111f", fontWeight: 700, textDecoration: "none" }}>Accéder au bot Telegram</a>
        <h2 style={{ marginTop: 54, fontSize: 22 }}>Explore les rubriques</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12 }}>
          {categories.map(([emoji, name]) => <div key={name} style={{ padding: 18, border: "1px solid #26324a", borderRadius: 12, background: "#121a2d" }}><span style={{ fontSize: 22 }}>{emoji}</span><div style={{ marginTop: 10, fontWeight: 600 }}>{name}</div></div>)}
        </div>
        <div style={{ marginTop: 28, padding: 20, border: "1px solid #34415d", borderRadius: 14, background: "#121a2d" }}>
          <strong>⭐ Bibliothèque Premium</strong>
          <p style={{ color: "#b8c2d6", lineHeight: 1.6, marginBottom: 0 }}>Des prompts avancés et des collections spécialisées. Les modalités d’accès seront annoncées à l’ouverture.</p>
        </div>
        <p style={{ color: "#75829a", fontSize: 12, marginTop: 36 }}>Masterbot · Catalogue de prompts en français</p>
      </div>
    </main>
  );
}
