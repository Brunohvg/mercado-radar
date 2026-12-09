"use client";

import { useState } from "react";
import Link from "next/link";
import { storePurchaseCeiling } from "@/lib/store-opportunities";
import { brl, parseNumber } from "@/components/sourcing/format";

type Settings = { tax:number|null; operating:number|null; margin:number|null };
export function OpportunityPurchaseCeiling({ settings, baseCost, hasComplement }: {
  settings: Settings; baseCost: number | null; hasComplement: boolean;
}) {
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("");
  const [shipping, setShipping] = useState("");
  const [confirmedBase, setConfirmedBase] = useState(false);
  const result = storePurchaseCeiling({
    ...settings, price:parseNumber(price), fee:parseNumber(fee), shipping:parseNumber(shipping),
    baseCost: confirmedBase ? baseCost : null,
  });
  const missingSettings = settings.tax == null || settings.operating == null || settings.margin == null;
  return (
    <details className="store-idea-simulation">
      <summary>Calcular teto de compra</summary>
      <p>Use o preço e os custos do <strong>kit que você quer testar</strong>. As taxas do anúncio atual podem ser diferentes.</p>
      <div className="store-idea-fields">
        <label>Preço de venda do kit (R$)<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="Ex.: 59,90"/></label>
        <label>Tarifa total do Mercado Livre (R$)<input inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} placeholder="Comissão + tarifa fixa"/></label>
        <label>Frete pago por você (R$)<input inputMode="decimal" value={shipping} onChange={e => setShipping(e.target.value)} placeholder="Use 0 só se confirmado"/></label>
      </div>
      {baseCost != null && <label className="store-idea-confirm"><input type="checkbox" checked={confirmedBase} onChange={e => setConfirmedBase(e.target.checked)}/>
        Usar o custo cadastrado da base ({brl(baseCost)}) nesta simulação
      </label>}
      <p>{missingSettings ? <Link href="/configuracoes">Confirme imposto, operação e margem nas configurações</Link> :
        <>Meta de margem de {settings.margin}% · Imposto de {settings.tax}% · {brl(settings.operating)} de embalagem e operação.</>}</p>
      <div className="store-idea-result" aria-live="polite">
        {!result ? "Informe preço, tarifa e frete em reais, com até duas casas decimais." : result.viable
          ? <><strong>{brl(result.total)}</strong> de custo máximo para os produtos do kit.
            {result.remaining != null && <p>{result.remaining < 0
              ? "O custo cadastrado da base já passa do teto."
              : hasComplement ? `Sobram até ${brl(result.remaining)} para o complemento.` : `Sobram ${brl(result.remaining)} depois do custo cadastrado.`}</p>}
            <small>Simulação antes de publicidade e devoluções. Não autoriza compra.</small></>
          : <strong>Não sobra valor para comprar os produtos do kit mantendo essa margem.</strong>}
      </div>
    </details>
  );
}
