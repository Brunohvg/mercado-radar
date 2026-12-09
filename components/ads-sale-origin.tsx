import { adsOriginTotal, type AdsOriginBreakdown } from "@/lib/ads-origin";

const format = new Intl.NumberFormat("pt-BR");
const labels = [
  { key: "withoutAds", label: "Sem Product Ads", description: "Sem clique atribuído ao Product Ads." },
  { key: "direct", label: "Ads direto", description: "Comprou o produto em que clicou." },
  { key: "indirect", label: "Ads indireto", description: "Clicou em um anúncio pago e comprou outro produto da loja." },
] as const;

export function AdsSaleOrigin({ values, campaign = false, loading = false }: { values?: AdsOriginBreakdown; campaign?: boolean; loading?: boolean }) {
  const total = values ? adsOriginTotal(values) : null;
  const hasData = values && labels.some(({ key }) => values[key] != null);
  return <details className="pub-origin">
    <summary>Origem das vendas</summary>
    <div className="pub-origin-body">
      {loading ? <p role="status">Carregando origens…</p> : !hasData ? <p>O Mercado Ads não informou a divisão {campaign ? "desta campanha" : "da conta"} neste período.</p> : <>
        {total != null && total > 0 && values && <div className="pub-origin-bar" aria-hidden="true">
          {labels.map(({ key }) => <span key={key} className={key} style={{ flexGrow: values[key] ?? 0 }} />)}
        </div>}
        <dl className="pub-origin-values">{labels.map(({ key, label, description }) => (
          <div key={key}>
            <dt><i className={key} aria-hidden="true" />{label}</dt>
            <dd>{values?.[key] == null ? "Não informado" : format.format(values[key])}</dd>
            <dd className="pub-origin-definition">{description}</dd>
          </div>
        ))}</dl>
        {total == null && <p>Divisão parcial. O gráfico só aparece quando as três origens são informadas.</p>}
      </>}
      <p>Fonte: Mercado Ads. Conta cada produto diferente no carrinho. “Sem Product Ads” se refere aos produtos patrocinados, não a todas as vendas da loja. Esses totais não identificam pedidos individuais.</p>
    </div>
  </details>;
}
