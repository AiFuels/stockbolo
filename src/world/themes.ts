export const themes = {
  courtyard: {
    name: 'Mango Courtyard', description: 'A traditional garden restaurant',
    cook: 'Simmering on the stove', serve: 'Two cutting chais, ready!',
  },
  roastery: {
    name: 'Block Roastery', description: 'A concrete specialty coffee bar',
    cook: 'Grinding a fresh batch', serve: 'Double espresso, ready!',
  },
  lounge: {
    name: 'Canopy Coffee', description: 'A walnut and brass coffee lounge',
    cook: 'Pulling an espresso shot', serve: 'Your latte is ready!',
  },
  bazaar: {
    name: 'Chaat Gali', description: 'A street market with food carts',
    cook: 'Tikkis sizzling on the tawa', serve: 'Chaat is ready!',
  },
};

export type Venue = keyof typeof themes;

export function isVenue(key: string | null): key is Venue {
  return !!key && Object.hasOwn(themes, key);
}
