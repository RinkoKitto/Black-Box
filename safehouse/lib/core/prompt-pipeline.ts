// lib/core/prompt-pipeline.ts
// Pluggable prompt contributor pipeline so feature modules inject context blocks
// without llm-prompt-assembler.ts importing every feature directly.

export interface PromptContributionContext {
  characterId: string;
  sessionId?: string;
  isGroup?: boolean;
  /** True when inside an isolated IF-line branch (never write back to mainline). */
  isIsolatedBranch?: boolean;
}

export interface PromptContribution {
  id: string;
  content: string;
  position?: "system_tail" | "context_note";
}

export interface PromptContributor {
  id: string;
  ownerFeature: string;
  /** Lower number runs earlier (default: 100). */
  priority?: number;
  build: (ctx: PromptContributionContext) => PromptContribution | null | Promise<PromptContribution | null>;
}

const contributors = new Map<string, PromptContributor>();

export function registerPromptContributor(contributor: PromptContributor): void {
  contributors.set(contributor.id, contributor);
}

export function unregisterFeaturePromptContributors(ownerFeature: string): void {
  for (const [id, item] of contributors.entries()) {
    if (item.ownerFeature === ownerFeature) {
      contributors.delete(id);
    }
  }
}

export function collectPromptContributionsSync(
  ctx: PromptContributionContext,
): PromptContribution[] {
  const ordered = Array.from(contributors.values()).sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );
  const results: PromptContribution[] = [];
  for (const contributor of ordered) {
    try {
      const item = contributor.build(ctx);
      if (item && !(item instanceof Promise) && item.content.trim()) {
        results.push(item);
      }
    } catch (err) {
      console.warn(`[PromptPipeline] sync contributor "${contributor.id}" failed:`, err);
    }
  }
  return results;
}

export async function collectPromptContributions(
  ctx: PromptContributionContext,
): Promise<PromptContribution[]> {
  const ordered = Array.from(contributors.values()).sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );
  const results: PromptContribution[] = [];
  for (const contributor of ordered) {
    try {
      const item = await contributor.build(ctx);
      if (item && item.content.trim()) {
        results.push(item);
      }
    } catch (err) {
      console.warn(`[PromptPipeline] contributor "${contributor.id}" failed:`, err);
    }
  }
  return results;
}
