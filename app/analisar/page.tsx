"use client";
import { useState } from "react";
import { AppNavigation } from "@/components/app-navigation";
import { ProductAnalyzer } from "@/components/product-analyzer";
import { QuickCalculator } from "@/components/quick-calculator";

/** Uma calculadora só, com dois pontos de partida: um anúncio que já existe ou um produto novo. */
export default function AnalyzePage() {
  const [advanced, setAdvanced] = useState(false);
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content calc-page">
        <header className="calc-hero">
          <p className="vr-eyebrow">Calcular lucro</p>
          <h1>Quanto sobra em cada venda?</h1>
          <p>
            O Radar desconta comissão do Mercado Livre, tarifa, frete, imposto e custo do produto. Sem o custo, ele diz
            quanto você pode pagar ao fornecedor.
          </p>
        </header>
        <div className="calc-start" role="group" aria-label="Por onde começar">
          <button type="button" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>
            <strong>Tenho o anúncio</strong>
            <span>Cole o link de um anúncio seu ou de outro vendedor</span>
          </button>
          <button type="button" aria-pressed={advanced} onClick={() => setAdvanced(true)}>
            <strong>Produto novo ou kit</strong>
            <span>Escreva o nome ou o código de barras e monte o preço</span>
          </button>
        </div>
        <div hidden={advanced}><QuickCalculator embedded /></div>
        {advanced && <ProductAnalyzer embedded />}
      </section>
    </main>
  );
}
