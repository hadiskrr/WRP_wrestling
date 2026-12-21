const c = n => `rgb(var(--${n}) / <alpha-value>)`;
module.exports = {
  content: ['./index.html', './phone.html', './admin.html', './*.js', '!./tailwind.config.js', '!./node_modules/**'],
  theme: {
    extend: {
      colors: {
        bg: c('bg'), surface: c('surface'), raised: c('raised'),
        line: 'rgb(255 255 255 / 0.09)', ink: c('ink'), mute: c('mute'), dim: c('dim'),
        accent: c('accent'), red: c('red'), blue: c('blue'), green: c('green'), amber: c('amber'),
      },
      borderRadius: { sm: '8px', md: '14px', lg: '20px' },
      boxShadow: { card: '0 1px 2px rgb(0 0 0 / .4)', pop: '0 12px 40px rgb(0 0 0 / .5)' },
      fontFamily: { sans: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'], disp: ['Barlow', 'system-ui', 'sans-serif'] },
      transitionDuration: { fast: '120ms', base: '200ms', slow: '320ms' },
    },
  },
};
