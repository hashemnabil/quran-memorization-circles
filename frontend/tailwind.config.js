/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Tajawal', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      colors: {
        primary: {
          50: '#eef7f6',
          100: '#e2efee',
          200: '#b9dcda',
          300: '#8dc7c7',
          400: '#5ca9ac',
          500: '#32898e',
          600: '#247b80',
          700: '#1c696e',
          800: '#165257',
          900: '#123b40',
          950: '#101c20',
        },
        gold: {
          50: '#fdf9ed',
          100: '#f8efcd',
          200: '#f1dc98',
          300: '#D5BA92',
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
