import phantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };

export function authoredShip(
  family = 'articulated-striker',
  preserveAuthoredColors = true,
) {
  return {
    id: phantom.id,
    version: '1',
    category: 'ships',
    procedural: true,
    compatibility: {
      usage: 'ship-exterior-v1',
      floraAppearanceVersions: [],
      shipFamilies: [family],
      preserveAuthoredColors,
    },
    document: structuredClone(phantom),
  };
}
