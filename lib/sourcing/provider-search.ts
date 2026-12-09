import { consumeIntelligenceRequest } from "@/lib/intelligence-access";
import { aiSupplierSearchEnabled, runAiSupplierResearch } from "@/lib/sourcing/ai-research-run";
import type { ProductIdentity } from "@/lib/sourcing/identity";
import { braveProvider, searchSuppliers, withAiResearch } from "@/lib/sourcing/search";
import type { sourcingUser } from "@/lib/sourcing/service";

export async function searchWithConfiguredSources(
  user: Awaited<ReturnType<typeof sourcingUser>>,
  identity: ProductIdentity,
  categoryPath: string[] = [],
) {
  const key = process.env.BRAVE_SEARCH_API_KEY?.trim();
  const useAi = aiSupplierSearchEnabled();
  if (key || useAi) {
    try {
      await consumeIntelligenceRequest(user.workspaceId, user.workspace.dailyRequestLimit);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "QUOTA") throw error;
      return { ...(await searchSuppliers(identity, null)), message: "Limite diário atingido. A pesquisa manual continua disponível." };
    }
  }
  const [outcome, ai] = await Promise.all([
    searchSuppliers(identity, key ? braveProvider(key) : null),
    useAi ? runAiSupplierResearch(identity, { categoryPath }) : null,
  ]);
  return ai ? withAiResearch(outcome, ai.research, ai.candidates) : outcome;
}
