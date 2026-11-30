"use client";
import { useState } from "react";
import { AppNavigation } from "@/components/app-navigation";
import { ProductAnalyzer } from "@/components/product-analyzer";
import { QuickCalculator } from "@/components/quick-calculator";

export default function AnalyzePage() {
  const [advanced, setAdvanced] = useState(false);
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <div className="calc-mode" role="group" aria-label="Tipo de cálculo">
          <button type="button" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>Calcular por anúncio</button>
          <button type="button" aria-pressed={advanced} onClick={() => setAdvanced(true)}>Simular produto ou kit</button>
        </div>
        <div hidden={advanced}><QuickCalculator /></div>
        {advanced && <ProductAnalyzer />}
      </section>
    </main>
  );
}
