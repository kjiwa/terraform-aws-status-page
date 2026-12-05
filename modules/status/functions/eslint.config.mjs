export default [
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
    },
    rules: {
      complexity: 'error',
      'no-undef': 'error',
      'no-unused-vars': ['error', { varsIgnorePattern: '^handler$' }],
    },
  },
];
