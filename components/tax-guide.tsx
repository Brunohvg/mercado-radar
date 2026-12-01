import { BILLING_BASICS, BILLING_HELP, CPF_TAX_GUIDE, TAX_DISCLAIMER } from "@/lib/fees-glossary";

const KIND_LABEL = { saleFee: "Tarifa de venda", shipping: "Envios", ads: "Publicidade", other: "Outras cobranças" } as const;

/** O que cada cobrança significa e o básico de impostos para quem vende no CPF. */
export function TaxGuide() {
  return (
    <section className="clean-panel rc-panel" aria-labelledby="guide-title">
      <header className="rc-head">
        <div>
          <p className="rc-kicker">Entenda</p>
          <h3 id="guide-title">Cobranças e impostos, sem complicação</h3>
          <p className="rc-sub">O que cada coisa cobrada significa e o que muda entre vender no CPF e ser MEI.</p>
        </div>
      </header>
      <div className="rc-cols guide-cols">
        <div className="rc-block">
          <h4>O que o Mercado Livre cobra</h4>
          <dl className="guide-list">
            {(Object.keys(BILLING_HELP) as Array<keyof typeof BILLING_HELP>).map((k) => (
              <div key={k}>
                <dt>{KIND_LABEL[k]}</dt>
                <dd>{BILLING_HELP[k]}</dd>
              </div>
            ))}
          </dl>
          <ul className="guide-basics">
            {BILLING_BASICS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div className="rc-block">
          <h4>Impostos para quem vende no CPF</h4>
          <div className="guide-acc">
            {CPF_TAX_GUIDE.map((g, i) => (
              <details key={g.title} open={i === 0}>
                <summary>{g.title}</summary>
                <p>{g.text}</p>
              </details>
            ))}
          </div>
          <p className="rc-note">{TAX_DISCLAIMER}</p>
        </div>
      </div>
    </section>
  );
}
