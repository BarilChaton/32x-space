import phantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };
import catalogue from '../src/game/assets/officialCatalogue.json' with { type: 'json' };

// Existing ship fixtures use the frozen revision, not the user's editable draft.
const released = catalogue.records.find((record) => record.id === phantom.id && record.version === '1');
if (!released) throw new Error('The released Phantom Shard fixture is unavailable.');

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
    document: structuredClone(released.document),
  };
}
