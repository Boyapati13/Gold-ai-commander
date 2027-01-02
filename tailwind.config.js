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
        canvas: '#101310', surface: '#171c18', elevated: '#1e2620',
        line: 'rgba(255,255,255,0.08)',
        gold: { 200: '#efe4d2', 300: '#e4d3b4', 400: '#d7c4a1', 500: '#b7a484', 600: '#8f8268', 700: '#6e6450', 900: '#3a3428' },
      },
    },
  },
};
