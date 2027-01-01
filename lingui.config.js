module.exports = {
  sourceLocale: 'en',
  locales: ['en', 'lv'],
  catalogs: [
    {
      path: '<rootDir>/src/i18n/locales/{locale}/messages',
      include: ['<rootDir>/src'],
    },
  ],
  compileNamespace: 'ts',
};
