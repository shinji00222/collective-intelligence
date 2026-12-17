import js from '@eslint/js'
import globals from 'globals'

const baseRules = {
  ...js.configs.recommended.rules,
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
}

export default [
  {
    files: ['lib/**/*.js', 'index.js', 'test/twin*.js'],
    languageOptions: { globals: globals.node },
    rules: {
      ...baseRules,
      'no-restricted-imports': ['error', { patterns: ['**/app/**', '**/client.js'] }],
    },
  },
  {
    files: [
      'app/server/**/*.{js,mjs}',
      'scripts/**/*.mjs',
      'test/app-*.test.js',
      'test/windows-*.test.js',
      'test/standalone-backend.test.js',
    ],
    languageOptions: { globals: globals.node },
    rules: {
      ...baseRules,
    },
  },
]
