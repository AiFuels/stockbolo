import type { Palette } from './batch';

type Theme = {
  name: string;
  colors: string[];
  paint: Palette;
};

export const themes: Record<string, Theme> = {
  courtyard: { name: 'Mango Courtyard', colors: ['#ce6235','#ffbf4d','#197468'], paint: {} },
  coast: {
    name: 'Konkan Coast', colors: ['#145f89','#fff3cc','#32a5a0'],
    paint: {
      '#a84129':'#18436e', '#c55431':'#1d6594', '#d9683e':'#2889b9', '#e37f4d':'#60b9d3', '#bd4926':'#225683',
      '#efb865':'#ffedc3', '#ffe1a2':'#fff9e3', '#197468':'#208d9b', '#2d9782':'#44bcbd', '#105449':'#154f71',
      '#b12c34':'#167892', '#0e9b90':'#ed8036', '#45c6ad':'#ffc85b', '#09605e':'#ab4c18',
      '#bd743f':'#c88d59', '#bc7139':'#ca965f', '#cf884b':'#e2ae73', '#c78149':'#d4a06a','#b76c37':'#d7985f',
      '#c83269':'#f4b747', '#ef6685':'#fff2be', '#849f4b':'#88ae68', '#3c9e90':'#3baebc',
    },
  },
  rose: {
    name: 'Jaipur Haveli', colors: ['#9f3856','#ffb497','#79376a'],
    paint: {
      '#a84129':'#872947', '#c55431':'#b23f62', '#d9683e':'#d96174', '#e37f4d':'#f08686', '#bd4926':'#9c3157',
      '#efb865':'#ffa583', '#ffe1a2':'#ffe9cb', '#197468':'#75446f', '#2d9782':'#ac5c88', '#105449':'#512845',
      '#b12c34':'#9c2460', '#0e9b90':'#b54160', '#45c6ad':'#ffae9b', '#09605e':'#7e2b52',
      '#bd743f':'#a65039', '#bc7139':'#b5604a', '#cf884b':'#d17c56', '#c78149':'#c9714d','#b76c37':'#be6b4a',
      '#ff692a':'#df3058','#ffac27':'#ffbc96','#c83269':'#f14979','#ef6685':'#ffa9be',
    },
  },
};
