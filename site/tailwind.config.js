// Gera o tw.css do site: npx tailwindcss@3.4.17 -c site/tailwind.config.js -i site/tailwind.in.css -o site/tw.css --minify
module.exports = {
  content: [__dirname + '/index.html'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'sans-serif'], display: ['Plus Jakarta Sans', 'Inter', 'sans-serif'] },
      colors: {
        brand: { DEFAULT: '#5865F2', hover: '#4752C4', light: '#7983F5' },
        surface: { bg: '#0b0e14', card: '#11151f', elevated: '#181d2a', discord: '#313338', discordDark: '#2b2d31', discordDeep: '#1e1f22' },
      },
      animation: { marquee: 'marquee 32s linear infinite' },
      keyframes: { marquee: { '0%': { transform: 'translateX(0%)' }, '100%': { transform: 'translateX(-50%)' } } },
    },
  },
};
