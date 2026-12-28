/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './App.tsx', './index.tsx', './components/**/*.{ts,tsx}', './hooks/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Manrope', 'system-ui', 'sans-serif'],
        sans: ['DM Sans', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        canvas: '#0b0e12', surface: '#11161d', elevated: '#161c25',
        line: 'rgba(255,255,255,0.08)',
        gold: { 200: '#f5e1a9', 300: '#f0d48b', 400: '#e5be5c', 500: '#d4a843', 600: '#b3892c', 700: '#906a22', 900: '#4a3717' },
      },
    },
  },
};
