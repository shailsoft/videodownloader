// Style treatments retain the source person; these are not identity replacements.
export const CHARACTER_PRESETS = {
  protagonist: { id: 'protagonist', name: 'Everyday protagonist', description: 'Natural colors and a clean illustrated portrait.', strength: 0.9, filter: 'eq=saturation=1.02:contrast=1.02', colors: ['#334155', '#f5ccae', '#f8fafc'] },
  adventurer: { id: 'adventurer', name: 'Adventure hero', description: 'Bold colors and stronger contrast.', strength: 1, filter: 'eq=saturation=1.15:contrast=1.08', colors: ['#166534', '#eab308', '#f97316'] },
  storyteller: { id: 'storyteller', name: 'Pastel storyteller', description: 'Soft contrast with a warm pastel finish.', strength: 0.85, filter: 'eq=saturation=0.85:contrast=0.96:brightness=0.02', colors: ['#f9a8d4', '#c4b5fd', '#fef3c7'] },
  detective: { id: 'detective', name: 'Ink detective', description: 'Muted colors and dramatic ink-like contrast.', strength: 1, filter: 'eq=saturation=0.3:contrast=1.12', colors: ['#0f172a', '#64748b', '#e2e8f0'] },
};

export function suggestCharacters({ brightness, saturation, visualChange }) {
  const scores = {
    protagonist: 0.7 + (1 - visualChange) * 0.15,
    adventurer: 0.45 + saturation * 0.4 + visualChange * 0.2,
    storyteller: 0.35 + brightness * 0.4 + (1 - saturation) * 0.2,
    detective: 0.4 + (1 - brightness) * 0.4 + (1 - saturation) * 0.15,
  };
  const reasons = {
    protagonist: 'A neutral treatment balances the sampled colors and preserves recognizable features.',
    adventurer: 'Suggested from the color intensity and visual changes between sampled frames.',
    storyteller: 'Suggested from the sampled brightness and softer color palette.',
    detective: 'Suggested from the sampled shadows and restrained color palette.',
  };
  return Object.values(CHARACTER_PRESETS).sort((a, b) => scores[b.id] - scores[a.id])
    .map(({ filter, strength, ...preset }) => ({ ...preset, reason: reasons[preset.id] }));
}
