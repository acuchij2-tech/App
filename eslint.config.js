import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'dist_windows/**/*',
      'www/**/*',
      'node_modules/**/*',
      'drizzle/**/*',
      'java/**/*',
      'scripts/**/*',
      'src/**/*',
      '*.ts',
      '*.mjs',
      '*.cjs',
      '*.js',
      '!eslint.config.js',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
