export default [
  {
    ignores: [
      'dist/**',
      'dist-server/**',
      'dist-electron/**',
      'version 2.0/**',
      'release/**',
      'node_modules/**',
      'test-results/**',
    ],
  },
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    rules: {
      'no-unused-vars': 'warn',
      'no-undef': 'off',
    },
  },
];
