import Link from "next/link";

// Abas que agrupam telas antigas sob os itens do menu enxuto.
export const SECTION_TABS = {
  configuracoes: [
    { href: "/configuracoes", label: "Metas e impostos" },
    { href: "/integracoes", label: "Mercado Livre" },
    { href: "/extensao", label: "Extensão" },
  ],
  anuncios: [
    { href: "/anuncios", label: "Anúncios" },
    { href: "/melhorar-anuncio", label: "Melhorar anúncio" },
    { href: "/promocoes", label: "Promoções" },
    { href: "/publicidade", label: "Publicidade" },
  ],
  compras: [
    { href: "/reposicao", label: "Reposição" },
    { href: "/estoque", label: "Dinheiro no estoque" },
    { href: "/produtos", label: "Custos dos produtos" },
    { href: "/fornecedores", label: "Fornecedores" },
  ],
  mercado: [
    { href: "/monitoramento", label: "Monitoramento" },
    { href: "/mercado", label: "Preços do mercado" },
    { href: "/mercado/comparar", label: "Comparar preços" },
  ],
} as const;

export function SectionTabs({ section, current }: { section: keyof typeof SECTION_TABS; current: string }) {
  return (
    <nav className="section-tabs" aria-label="Seções">
      {SECTION_TABS[section].map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={tab.href === current ? "page" : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
