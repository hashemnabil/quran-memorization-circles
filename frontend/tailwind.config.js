import colors from 'tailwindcss/colors';
const token = name => `rgb(var(--${name}-rgb) / <alpha-value>)`;

const surface = {
  emerald: { ...colors.emerald, 50: token('success-surface'), 100: token('success-surface') },
  white: token('surface'),
  slate: { ...colors.slate, 50: token('surface-muted'), 100: token('sage'), 200: token('surface-raised') },
};
const foreground = {
  emerald: { ...colors.emerald, 500: token('success-ink'), 600: token('success-ink'), 700: token('success-ink'), 800: token('success-ink'), 900: token('success-ink'), 950: token('success-ink') },
  slate: { ...colors.slate, 300: token('muted'), 400: token('muted'), 500: token('muted'), 600: token('muted'), 700: token('ink'), 800: token('ink'), 900: token('ink'), 950: token('ink') },
};
const border = {
  slate: { ...colors.slate, 100: token('line'), 200: token('line'), 300: token('control-line') },
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-ui)'],
      },
      backgroundColor: surface,
      textColor: { ...foreground, primary: { 50: token('ivory'), 100: token('ivory'), 500: token('accent-ink'), 600: token('accent-ink'), 700: token('accent-ink'), 800: token('accent-ink'), 900: token('ink') } },
      placeholderColor: foreground,
      borderColor: border,
      divideColor: border,
      colors: {
        // Petroleum brand palette.
        primary: {
          50: token('surface-muted'),
          100: token('sage'),
          200: '#b9dddc',
          300: '#8cc7ca',
          400: '#55a8ad',
          500: '#318e93',
          600: token('petrol-accent'),
          700: '#1d686d',
          800: token('petrol-deep'),
          900: '#0f3338',
          950: '#0b292e',
        },
        gold: {
          50: '#fdf9ed',
          100: '#f8efcd',
          200: '#f1dc98',
          300: token('sand'),
          400: '#e1a83e',
          500: '#d98c26',
          600: '#c06c1e',
          700: '#a04f1c',
          800: '#833f1d',
          900: '#6c351b',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 4px 16px rgba(16, 24, 40, 0.06)',
        'card-hover': '0 4px 8px rgba(16, 24, 40, 0.06), 0 12px 28px rgba(16, 24, 40, 0.10)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out',
        'slide-up': 'slide-up 0.25s ease-out',
      },
    },
  },
  plugins: [],
};
