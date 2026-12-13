// Voice tool: find_suppliers. Real wholesalers near the café from Google Places, via our server (/api/places).
// The tool itself is an entry in the registry (src/domain/tools.ts); this module keeps the names live.ts
// spreads in until it builds everything from the registry.
import { declarations, type FunctionDeclaration } from './domain/tools';
import { tools } from './store';

export const placesDeclarations: FunctionDeclaration[] = declarations().filter((d) => d.name === 'find_suppliers');

export const placesPrompt = 'New suppliers: call find_suppliers and quote only its results (name, distance, rating, open now). Never invent a supplier, rating or phone number. Adding one needs the owner\'s tap in the dashboard.';

export const placesTools = { find_suppliers: tools.find_suppliers };
