/**
 * perks/registry.ts — единый реестр всех премиум-перков.
 *
 * Чтобы добавить новый перк:
 *   1. Создать класс, реализующий Perk (см. CosmicAura для примера)
 *   2. Добавить запись в PERKS ниже
 *   3. Готово — он автоматически появится в магазине и в синке мультиплеера.
 */
import type { Perk, PerkDefinition, PerkFactory } from './Perk';
import { AuroraNameplate }  from './AuroraNameplate';
import { CosmicAura }       from './CosmicAura';
import { StarTrail }        from './StarTrail';
import { OrbitalCrystals }  from './OrbitalCrystals';
import { TitanForm }        from './TitanForm';

interface PerkEntry {
  def:     PerkDefinition;
  factory: PerkFactory;
}

export const PERKS: Record<string, PerkEntry> = {
  aurora_name: {
    def: {
      id:          'aurora_name',
      name:        'Аврора-корона',
      description: 'Переливающаяся корона над головой. Заметна издалека.',
      emoji:       '👑',
      priceStars:  50,
      tier:        'cheap',
      accentColor: '#ff5cf4',
    },
    factory: () => new AuroraNameplate(),
  },

  cosmic_aura: {
    def: {
      id:          'cosmic_aura',
      name:        'Космическая аура',
      description: 'Пульсирующее свечение вокруг персонажа. Меняет цвет по спектру.',
      emoji:       '🌌',
      priceStars:  150,
      tier:        'medium',
      accentColor: '#7b68ee',
    },
    factory: () => new CosmicAura(),
  },

  star_trail: {
    def: {
      id:          'star_trail',
      name:        'Звёздный шлейф',
      description: 'Сияющие искры остаются в воздухе за каждым шагом.',
      emoji:       '✨',
      priceStars:  250,
      tier:        'medium',
      accentColor: '#ffe066',
    },
    factory: () => new StarTrail(),
  },

  orbital_crystals: {
    def: {
      id:          'orbital_crystals',
      name:        'Орбитальные кристаллы',
      description: '3 светящихся кристалла кружат вокруг тебя на орбите.',
      emoji:       '💠',
      priceStars:  500,
      tier:        'rare',
      accentColor: '#00e5ff',
    },
    factory: () => new OrbitalCrystals(),
  },

  titan_form: {
    def: {
      id:          'titan_form',
      name:        'Форма титана',
      description: 'Удваивает размер персонажа. Самый редкий статусный перк.',
      emoji:       '🗿',
      priceStars:  1000,
      tier:        'legendary',
      accentColor: '#ffd700',
    },
    factory: () => new TitanForm(),
  },
};

/** Список всех перков в стабильном порядке (для UI) */
export const PERK_LIST: PerkDefinition[] = [
  PERKS['aurora_name'].def,
  PERKS['cosmic_aura'].def,
  PERKS['star_trail'].def,
  PERKS['orbital_crystals'].def,
  PERKS['titan_form'].def,
];

/** Создать runtime-экземпляр перка по id (или null, если такого id нет) */
export function createPerk(id: string): Perk | null {
  const entry = PERKS[id];
  return entry ? entry.factory() : null;
}

/** Получить определение перка по id */
export function getPerkDef(id: string): PerkDefinition | null {
  return PERKS[id]?.def ?? null;
}
